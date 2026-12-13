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

# The "File name" box: UI Automation finds it on some Windows builds (Edit 1001 in a Save
# dialog, 1148 in an Open dialog), but on the windows-2022 runner neither dialog exposes it
# (run 49131543626: only the list view's column edits). The fallback is the keyboard, the
# way an operator works: Alt+N focuses "File name" in both dialogs, the path is typed, Enter.
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace Native -Name Win32 -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hWnd);'
Start-Sleep -Milliseconds 1000  # let the dialog finish building its controls
$editType = New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
$edit = $null
foreach ($id in @('1001', '1148')) {
  $byId = New-Object System.Windows.Automation.AndCondition($editType, (New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, $id)))
  $edit = $dialog.FindFirst($scopeDescendants, $byId)
  if ($edit) { break }
}
if ($edit) {
  $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Path)
  $okCond = New-Object System.Windows.Automation.AndCondition(
    (New-Object System.Windows.Automation.PropertyCondition($AE::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)),
    (New-Object System.Windows.Automation.PropertyCondition($AE::AutomationIdProperty, '1'))
  )
  $ok = $dialog.FindFirst($scopeDescendants, $okCond)
  if (-not $ok) { Cancel-Dialog; throw "dialog '$Title' has no default (IDOK) button" }
  # AutomationId "1" is IDOK, the Save / Open button of every common file dialog.
  $ok.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  Write-Output "typed via UI Automation"
} else {
  $hwnd = [System.IntPtr]$dialog.Current.NativeWindowHandle
  [void][Native.Win32]::SetForegroundWindow($hwnd)
  Start-Sleep -Milliseconds 500
  $escaped = [regex]::Replace($Path, '[+^%~(){}\[\]]', [System.Text.RegularExpressions.MatchEvaluator]{ param($m) '{' + $m.Value + '}' })
  [System.Windows.Forms.SendKeys]::SendWait('%n')
  Start-Sleep -Milliseconds 300
  [System.Windows.Forms.SendKeys]::SendWait('^a')
  [System.Windows.Forms.SendKeys]::SendWait($escaped)
  Start-Sleep -Milliseconds 300
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}')
  Write-Output "typed via keyboard (Alt+N)"
}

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
