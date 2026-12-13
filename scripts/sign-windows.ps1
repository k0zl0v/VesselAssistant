# Authenticode signature of one file through SSL.com eSigner (PROJ-0021/09, ADR-0016).
#
# Tauri calls it as `bundle.windows.signCommand` for the app exe, the NSIS installer and
# uninstaller and the MSI; the config comes from scripts/ci-signing.mjs and exists only when the
# four ES_* secrets are set. CodeSignTool signs in place with the cloud key and timestamps the
# signature with the SSL.com TSA: the signature stays valid after the certificate expires.
#
#   pwsh -File scripts/sign-windows.ps1 <file>
#   env: ES_USERNAME, ES_PASSWORD, ES_CREDENTIAL_ID, ES_TOTP_SECRET, CODESIGNTOOL_DIR
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'

foreach ($name in 'ES_USERNAME', 'ES_PASSWORD', 'ES_CREDENTIAL_ID', 'ES_TOTP_SECRET', 'CODESIGNTOOL_DIR') {
  if (-not [Environment]::GetEnvironmentVariable($name)) { throw "sign-windows: $name is not set" }
}
$tool = Join-Path $env:CODESIGNTOOL_DIR 'CodeSignTool.bat'
if (-not (Test-Path $tool)) { throw "sign-windows: $tool not found" }

Push-Location $env:CODESIGNTOOL_DIR
try {
  $output = & $tool sign `
    "-username=$env:ES_USERNAME" `
    "-password=$env:ES_PASSWORD" `
    "-credential_id=$env:ES_CREDENTIAL_ID" `
    "-totp_secret=$env:ES_TOTP_SECRET" `
    "-input_file_path=$File" `
    '-override' 2>&1 | Out-String
  $code = $LASTEXITCODE
} finally {
  Pop-Location
}
Write-Host $output
# CodeSignTool has exited 0 on a refused request: the text decides as well as the exit code.
if ($code -ne 0 -or $output -notmatch 'Code signed successfully') {
  throw "sign-windows: CodeSignTool did not sign $File (exit $code)"
}
