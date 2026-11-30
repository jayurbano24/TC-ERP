# Habilita transactional_gate_authorized en stack QA aislado (requiere guard lab_gate.qa_tx=1).
param(
  [ValidateSet('on', 'off')]
  [string]$Mode = 'on'
)

$ErrorActionPreference = 'Stop'
$pgUrl = $env:ISOLATED_DATABASE_URL
if (-not $pgUrl) {
  $pgUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres'
}

$flag = if ($Mode -eq 'on') { 'true' } else { 'false' }
$sql = @"
SET lab_gate.qa_tx = '1';
SELECT public.lab_gate_qa_set_transactional_authorized($flag::boolean);
"@

Write-Host "lab_gate QA transactional_gate_authorized -> $Mode"
& psql $pgUrl -v ON_ERROR_STOP=1 -c $sql