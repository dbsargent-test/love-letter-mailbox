[CmdletBinding()]
param(
  [string]$VaultName = "kv-love-letter-mailbox",

  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Command
)

$ErrorActionPreference = "Stop"

$secretMap = [ordered]@{
  STORAGE_ACCOUNT_NAME      = "storage-account-name"
  STORAGE_ACCOUNT_KEY       = "storage-account-key"
  JWT_SECRET                = "jwt-secret"
  ACS_ENDPOINT              = "acs-endpoint"
  ACS_KEY                   = "acs-key"
  CONTENT_SAFETY_ENDPOINT   = "content-safety-endpoint"
  CONTENT_SAFETY_KEY        = "content-safety-key"
}

try {
  foreach ($entry in $secretMap.GetEnumerator()) {
    $value = az keyvault secret show `
      --vault-name $VaultName `
      --name $entry.Value `
      --query value `
      -o tsv

    if ([string]::IsNullOrWhiteSpace($value)) {
      throw "Key Vault secret '$($entry.Value)' is missing or blank."
    }

    Set-Item -Path "Env:$($entry.Key)" -Value $value
  }

  if ($Command -and $Command.Count -gt 0 -and $Command[0] -eq "--") {
    if ($Command.Count -eq 1) {
      $Command = @()
    } else {
      $Command = $Command[1..($Command.Count - 1)]
    }
  }

  if (-not $Command -or $Command.Count -eq 0) {
    Write-Host "Loaded Key Vault-backed environment variables for this process only:"
    $secretMap.Keys | Sort-Object | ForEach-Object { Write-Host "  $_" }
    exit 0
  }

  $executable = $Command[0]
  $arguments = @()
  if ($Command.Count -gt 1) {
    $arguments = $Command[1..($Command.Count - 1)]
  }

  & $executable @arguments
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
} finally {
  foreach ($name in $secretMap.Keys) {
    Remove-Item -Path "Env:$name" -ErrorAction SilentlyContinue
  }
}
