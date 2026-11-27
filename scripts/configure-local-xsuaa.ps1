param(
  [string]$ServiceInstance = "accrual-management-xsuaa",
  [string]$ServiceKeyName = "local-dev"
)

$ErrorActionPreference = "Stop"

$keyOutput = & cf service-key $ServiceInstance $ServiceKeyName 2>&1
$cfExitCode = $LASTEXITCODE
if ($cfExitCode -ne 0) {
  throw "Could not read the local XSUAA service key. Create it with: cf create-service-key $ServiceInstance $ServiceKeyName"
}

$keyText = $keyOutput -join [Environment]::NewLine
$jsonStart = $keyText.IndexOf("{")
$jsonEnd = $keyText.LastIndexOf("}")
if ($jsonStart -lt 0 -or $jsonEnd -le $jsonStart) {
  throw "Cloud Foundry returned an invalid service-key response."
}

$credentials = $keyText.Substring($jsonStart, $jsonEnd - $jsonStart + 1) | ConvertFrom-Json
if ($credentials.PSObject.Properties["credentials"]) {
  $credentials = $credentials.credentials
}
foreach ($requiredField in @("clientid", "clientsecret", "url", "xsappname")) {
  if (-not $credentials.PSObject.Properties[$requiredField]) {
    throw "The XSUAA service key is missing a required field: $requiredField"
  }
}

$repoRoot = Split-Path -Parent $PSScriptRoot
$binding = @{
  name = $ServiceInstance
  label = "xsuaa"
  tags = @("xsuaa")
  credentials = $credentials
}
$vcapServices = @{ xsuaa = @($binding) }

$backendConfig = @{ VCAP_SERVICES = $vcapServices }
$routerConfig = @{
  VCAP_SERVICES = $vcapServices
  destinations = @(
    @{
      name = "accrual-backend"
      url = "http://localhost:4000"
      forwardAuthToken = $true
    }
  )
}

$backendPath = Join-Path $repoRoot "backend\default-env.json"
$routerPath = Join-Path $repoRoot "approuter\default-env.json"
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($backendPath, ($backendConfig | ConvertTo-Json -Depth 20), $utf8NoBom)
[System.IO.File]::WriteAllText($routerPath, ($routerConfig | ConvertTo-Json -Depth 20), $utf8NoBom)

Write-Output "Created backend/default-env.json and approuter/default-env.json without displaying service-key credentials."
