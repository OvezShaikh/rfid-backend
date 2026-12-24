param(
  [Parameter(Mandatory=$true)][ValidateSet('status','send')][string]$Action,
  [Parameter(Mandatory=$true)][string]$Port,
  [Parameter(Mandatory=$true)][int]$BaudRate,
  [string]$PhoneNumber = '',
  [string]$Message = ''
)
$ErrorActionPreference = 'Stop'
$serial = $null
function Read-Until([System.IO.Ports.SerialPort]$PortObject, [string]$Needle, [int]$TimeoutMs) {
  $watch = [Diagnostics.Stopwatch]::StartNew()
  $buffer = ''
  while ($watch.ElapsedMilliseconds -lt $TimeoutMs) {
    Start-Sleep -Milliseconds 150
    $buffer += $PortObject.ReadExisting()
    if ($buffer.Contains($Needle)) { return $buffer }
    if ($buffer -match '(?m)^ERROR') { throw "Modem returned ERROR: $buffer" }
  }
  throw "Timed out waiting for modem response: $Needle. Response: $buffer"
}
try {
  $serial = New-Object -TypeName System.IO.Ports.SerialPort -ArgumentList @($Port, $BaudRate, [System.IO.Ports.Parity]::None, 8, [System.IO.Ports.StopBits]::One)
  $serial.ReadTimeout = 1000
  $serial.WriteTimeout = 3000
  $serial.DtrEnable = $true
  $serial.RtsEnable = $true
  $serial.Open()
  $serial.DiscardInBuffer()
  $serial.Write("AT`r")
  $null = Read-Until $serial 'OK' 5000
  if ($Action -eq 'status') {
    $serial.DiscardInBuffer()
    $serial.Write("AT+CSQ`r")
    $signal = Read-Until $serial 'OK' 5000
    $serial.DiscardInBuffer()
    $serial.Write("AT+CREG?`r")
    $network = Read-Until $serial 'OK' 5000
    $serial.DiscardInBuffer()
    $serial.Write("AT+CPIN?`r")
    $sim = Read-Until $serial 'OK' 5000
    $registered = ($network -match '\+CREG:\s*\d,1') -or ($network -match '\+CREG:\s*\d,5')
    $simReady = $sim -match 'READY'
    @{ success = $true; connected = $true; registered = $registered; simReady = $simReady; signal = (($signal -split '\r?\n' | Where-Object { $_ -match '\+CSQ:' } | Select-Object -First 1)); network = (($network -split '\r?\n' | Where-Object { $_ -match '\+CREG:' } | Select-Object -First 1)); sim = (($sim -split '\r?\n' | Where-Object { $_ -match '\+CPIN:' } | Select-Object -First 1)) } | ConvertTo-Json -Compress
  } else {
    if (-not $PhoneNumber -or -not $Message) { throw 'Recipient and message are required.' }
    $serial.DiscardInBuffer()
    $serial.Write("AT+CPIN?`r")
    $simCheck = Read-Until $serial 'OK' 5000
    if ($simCheck -notmatch 'READY') { throw 'The SIM is not ready. Check SIM PIN or SIM status.' }
    $serial.DiscardInBuffer()
    $serial.Write("AT+CREG?`r")
    $networkCheck = Read-Until $serial 'OK' 5000
    if (($networkCheck -notmatch '\\+CREG:\\s*\\d,1') -and ($networkCheck -notmatch '\\+CREG:\\s*\\d,5')) { throw 'The modem is not registered on the mobile network.' }
    $serial.DiscardInBuffer()
    $serial.Write("AT+CMGF=1`r")
    $null = Read-Until $serial 'OK' 5000
    $serial.DiscardInBuffer()
    $serial.Write("AT+CSCS=`"GSM`"`r")
    $null = Read-Until $serial 'OK' 5000
    $serial.DiscardInBuffer()
    $serial.Write("AT+CMGS=`"$PhoneNumber`"`r")
    $null = Read-Until $serial '>' 10000
    $serial.Write($Message)
    $serial.Write([string][char]26)
    $response = Read-Until $serial 'OK' 45000
    $reference = [regex]::Match($response, '\+CMGS:\s*(\d+)').Groups[1].Value
    if (-not $reference) { throw "Modem did not return a message reference. Response: $response" }
    @{ success = $true; messageReference = $reference } | ConvertTo-Json -Compress
  }
} catch {
  @{ success = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
} finally {
  if ($serial -and $serial.IsOpen) { $serial.Close() }
}
