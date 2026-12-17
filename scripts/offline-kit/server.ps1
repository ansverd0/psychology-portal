param(
    [int]$Port = 0,
    [switch]$NoBrowser
)

# Tiny static HTTP server for the offline flash-drive kit.
# Uses only built-in Windows PowerShell / .NET. Binds to loopback only.

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))
if (-not $root.EndsWith([System.IO.Path]::DirectorySeparatorChar)) {
    $root = $root + [System.IO.Path]::DirectorySeparatorChar
}

$mime = @{
    '.html' = 'text/html; charset=utf-8'
    '.css'  = 'text/css; charset=utf-8'
    '.js'   = 'application/javascript; charset=utf-8'
    '.mjs'  = 'application/javascript; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'
    '.svg'  = 'image/svg+xml'
    '.png'  = 'image/png'
    '.jpg'  = 'image/jpeg'
    '.jpeg' = 'image/jpeg'
    '.webp' = 'image/webp'
    '.ico'  = 'image/x-icon'
    '.txt'  = 'text/plain; charset=utf-8'
    '.woff2' = 'font/woff2'
}

$listener = $null
if ($Port -gt 0) {
    $candidates = @($Port)
} else {
    $candidates = @(8765..8795)
}

foreach ($p in $candidates) {
    try {
        $candidate = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p)
        $candidate.Start()
        $listener = $candidate
        $Port = $p
        break
    } catch {
        # Port is busy or unavailable: try the next one.
    }
}

if ($null -eq $listener) {
    Write-Host 'No free local port found. Close the program that uses the port and try again.'
    exit 1
}

$url = 'http://127.0.0.1:' + $Port + '/'
$ascii = [System.Text.Encoding]::ASCII
$utf8 = [System.Text.UTF8Encoding]::new($false)

function Send-Response {
    param(
        [System.IO.Stream]$Stream,
        [int]$Status,
        [string]$Reason,
        [string]$ContentType,
        [byte[]]$Body,
        [bool]$HeadOnly
    )
    $head = 'HTTP/1.1 ' + $Status + ' ' + $Reason + "`r`n" +
        'Content-Type: ' + $ContentType + "`r`n" +
        'Content-Length: ' + $Body.Length + "`r`n" +
        "Cache-Control: no-store`r`n" +
        "X-Content-Type-Options: nosniff`r`n" +
        "Connection: close`r`n`r`n"
    $headBytes = $ascii.GetBytes($head)
    $Stream.Write($headBytes, 0, $headBytes.Length)
    if (-not $HeadOnly -and $Body.Length -gt 0) {
        $Stream.Write($Body, 0, $Body.Length)
    }
    $Stream.Flush()
}

function Send-Text {
    param(
        [System.IO.Stream]$Stream,
        [int]$Status,
        [string]$Reason,
        [string]$Text,
        [bool]$HeadOnly
    )
    $bytes = $utf8.GetBytes($Text)
    Send-Response -Stream $Stream -Status $Status -Reason $Reason -ContentType 'text/plain; charset=utf-8' -Body $bytes -HeadOnly $HeadOnly
}

Write-Host ''
Write-Host '  База знаний психолога - офлайн-комплект для защиты'
Write-Host '  ===================================================='
Write-Host ('  Адрес: ' + $url)
Write-Host '  Это локальная копия: интернет не нужен, данные никуда не отправляются.'
Write-Host '  Не закрывайте это окно, пока показываете портал.'
Write-Host '  Остановить сервер: Ctrl+C или просто закройте окно.'
Write-Host ''

if (-not $NoBrowser) {
    try {
        Start-Process $url
    } catch {
        Write-Host ('Откройте в браузере вручную: ' + $url)
    }
}

while ($true) {
    $client = $null
    try {
        $client = $listener.AcceptTcpClient()
        $client.ReceiveTimeout = 2500
        $client.SendTimeout = 5000
        $stream = $client.GetStream()
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
        $requestLine = $reader.ReadLine()
        if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }
        while ($true) {
            $headerLine = $reader.ReadLine()
            if ([string]::IsNullOrEmpty($headerLine)) { break }
        }

        $tokens = $requestLine.Split(' ')
        if ($tokens.Length -lt 2) { continue }
        $method = $tokens[0].ToUpperInvariant()
        $target = $tokens[1]
        $headOnly = ($method -eq 'HEAD')
        if ($method -ne 'GET' -and -not $headOnly) {
            Send-Text -Stream $stream -Status 405 -Reason 'Method Not Allowed' -Text 'Method not allowed' -HeadOnly $false
            continue
        }

        $rawPath = ($target -split '\?', 2)[0]
        $path = [System.Uri]::UnescapeDataString($rawPath)
        if ($path.EndsWith('/')) { $path = $path + 'index.html' }
        $relative = $path.TrimStart('/')

        if ($relative.Contains('..') -or $relative.Contains('\') -or $relative.Contains(':')) {
            Send-Text -Stream $stream -Status 403 -Reason 'Forbidden' -Text 'Forbidden' -HeadOnly $headOnly
            continue
        }

        $full = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
        if (-not $full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
            Send-Text -Stream $stream -Status 403 -Reason 'Forbidden' -Text 'Forbidden' -HeadOnly $headOnly
            continue
        }
        if ([System.IO.Directory]::Exists($full)) {
            $full = Join-Path $full 'index.html'
        }

        if (-not [System.IO.File]::Exists($full)) {
            $notFound = Join-Path $root '404.html'
            if ([System.IO.File]::Exists($notFound)) {
                $body = [System.IO.File]::ReadAllBytes($notFound)
                Send-Response -Stream $stream -Status 404 -Reason 'Not Found' -ContentType 'text/html; charset=utf-8' -Body $body -HeadOnly $headOnly
            } else {
                Send-Text -Stream $stream -Status 404 -Reason 'Not Found' -Text 'Not found' -HeadOnly $headOnly
            }
            continue
        }

        $bytes = [System.IO.File]::ReadAllBytes($full)
        $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
        $type = $mime[$ext]
        if (-not $type) { $type = 'application/octet-stream' }
        Send-Response -Stream $stream -Status 200 -Reason 'OK' -ContentType $type -Body $bytes -HeadOnly $headOnly
    } catch {
        # Closed/idle browser connection: just drop it and wait for the next request.
    } finally {
        if ($client) {
            try { $client.Close() } catch { }
        }
    }
}
