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

$editCond = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)),
  (New-Object System.Windows.Automation.PropertyCondition($AE::NameProperty, 'File name:'))
)
$edit = $null
while (-not $edit) {
  if ((Get-Date) -gt $deadline) { throw "dialog '$Title' has no 'File name:' edit" }
  $edit = $dialog.FindFirst($scopeDescendants, $editCond)
  if (-not $edit) { Start-Sleep -Milliseconds 200 }
}
$edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Path)

# AutomationId "1" is IDOK, the Save / Open button of every common file dialog.
$okCond = New-Object System.Windows.Automation.AndCondition(
  (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)),
  (New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, '1'))
)
$ok = $dialog.FindFirst($scopeDescendants, $okCond)
if (-not $ok) { throw "dialog '$Title' has no default (IDOK) button" }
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
throw "dialog '$Title' is still open after confirming $Path"
