<#
  Answers the app's native Windows file dialog (plugin-dialog -> rfd -> IFileDialog) the way an
  operator does: waits for the window titled $Title, types $Path into "File name" and presses
  the default button (Save / Open). Used by e2e-smoke/specs/smoke.spec.ts so the fs scope is
  granted by plugin-dialog itself, not by a static capability entry.
#>
param(
  [Parameter(Mandatory = $true)][string]$Title,
  [Parameter(Mandatory = $true)][string]$Path,
  [int]$TimeoutSec = 30
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes

$AE = [System.Windows.Automation.AutomationElement]
$scopeChildren = [System.Windows.Automation.TreeScope]::Children
$scopeDescendants = [System.Windows.Automation.TreeScope]::Descendants
$windowCond = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Window)),
  (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, $Title))
)

# On a failure the dialog is cancelled (IDCANCEL, AutomationId "2"), so the app is not left
# blocked behind a modal window for the next smoke step.
function Cancel-Dialog {
  if (-not $script:dialog) { return }
  try {
    $cancelCond = New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, '2')
    $cancel = $script:dialog.FindFirst($scopeDescendants, $cancelCond)
    if ($cancel) { $cancel.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
  } catch { }
}

$deadline = (Get-Date).AddSeconds($TimeoutSec)
$dialog = $null
$attempt = 0
while (-not $dialog) {
  if ((Get-Date) -gt $deadline) { throw "no window titled '$Title' within $TimeoutSec s" }
  # A dialog owned by the app window is usually a child of the desktop; some builds nest it
  # under its owner, so every third try searches the whole tree.
  $scope = if ($attempt % 3 -eq 2) { $scopeDescendants } else { $scopeChildren }
  $dialog = $AE::RootElement.FindFirst($scope, $windowCond)
  $attempt++
  if (-not $dialog) { Start-Sleep -Milliseconds 300 }
}

# The "File name" box: AutomationId 1001 in a Save dialog, 1148 in an Open dialog (an Edit
# inside the ComboBox of the same id). Its Name is not reliable across Windows builds.
$editType = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
$edit = $null
while (-not $edit) {
  foreach ($id in @('1001', '1148')) {
    $byId = New-Object System.Windows.Automation.AndCondition($editType, (New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $id)))
    $edit = $dialog.FindFirst($scopeDescendants, $byId)
    if ($edit) { break }
  }
  if ($edit) { break }
  if ((Get-Date) -gt $deadline) {
    $all = $dialog.FindAll($scopeDescendants, $editType)
    $seen = @($all | ForEach-Object { "'$($_.Current.Name)'#$($_.Current.AutomationId)" }) -join ', '
    Cancel-Dialog
    throw "dialog '$Title' has no File name edit (1001/1148); edits seen: $seen"
  }
  Start-Sleep -Milliseconds 200
}
$edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Path)

# AutomationId "1" is IDOK, the Save / Open button of every common file dialog.
$okCond = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)),
  (New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, '1'))
)
$ok = $dialog.FindFirst($scopeDescendants, $okCond)
if (-not $ok) { Cancel-Dialog; throw "dialog '$Title' has no default (IDOK) button" }
$ok.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()

# The dialog must close; if it stays (e.g. an overwrite or "path not found" prompt) fail loudly.
# A closed window's cached element throws ElementNotAvailableException on a property read, and
# the desktop no longer lists a window with that title (the spec then checks the UI outcome).
$closeDeadline = (Get-Date).AddSeconds(10)
while ((Get-Date) -lt $closeDeadline) {
  $closed = $false
  try { $null = $dialog.Current.NativeWindowHandle } catch { $closed = $true }
  if ($closed -or -not $AE::RootElement.FindFirst($scopeChildren, $windowCond)) {
    Write-Output "answered '$Title' with $Path"
    exit 0
  }
  Start-Sleep -Milliseconds 300
}
Cancel-Dialog
throw "dialog '$Title' is still open after confirming $Path"
