# Emite variables ISOLATED_* desde stack tc-erp-isolated-cac (54431/54432)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$workdir = Join-Path $root '.supabase-isolated-cac-work'
& (Join-Path $root 'scripts\assert-isolated-cac-supabase-target.ps1') -Workdir (Join-Path $root 'supabase\isolated-cac')

$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
$statusRaw = (npx supabase status --workdir $workdir -o json 2>&1 | Out-String)
$ErrorActionPreference = $prevEap
$jsonStart = $statusRaw.IndexOf('{')
$jsonEnd = $statusRaw.LastIndexOf('}')
if ($jsonStart -lt 0 -or $jsonEnd -le $jsonStart) {
  throw 'CAC isolated Supabase not running. Run: npm run supabase:cac-isolated:reset'
}
$status = ($statusRaw.Substring($jsonStart, $jsonEnd - $jsonStart + 1) | ConvertFrom-Json)
$api = $status.API_URL.Trim().TrimEnd('/')
if ($api -ne 'http://127.0.0.1:54431') { throw "Unexpected API_URL: $api" }
if ($status.DB_URL -match 'gpvocfptmsskgfpacadl') { throw 'Refusing prod DB URL' }

Write-Output "export ISOLATED_SUPABASE_URL=$api"
Write-Output "export ISOLATED_SUPABASE_ANON_KEY=$($status.ANON_KEY)"
Write-Output "export ISOLATED_SUPABASE_SERVICE_ROLE_KEY=$($status.SERVICE_ROLE_KEY)"
Write-Output "export CLASSIFY_FULL_DATABASE_URL=$($status.DB_URL)"
Write-Output "export CAC_ISOLATED_SUPABASE_URL=$api"