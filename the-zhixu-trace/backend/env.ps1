param(
    [ValidateSet('build', 'check', 'test', 'shell', 'lock', 'up', 'stop', 'status', 'logs', 'integration')]
    [string]$Action = 'check'
)

$ErrorActionPreference = 'Stop'
$composePath = Join-Path $PSScriptRoot 'compose.yaml'
$dockerCommand = Get-Command docker -ErrorAction SilentlyContinue | Select-Object -First 1
$dockerExecutable = if ($dockerCommand) { $dockerCommand.Source } else { $null }
if (-not $dockerExecutable) {
    $dockerCandidates = @(
        (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'),
        (Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe')
    )
    $dockerExecutable = $dockerCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
}
if (-not $dockerExecutable) { throw '未找到 Docker，请安装并启动 Docker Desktop。' }

$composeArguments = @('compose', '--file', $composePath)
switch ($Action) {
    'build' { $arguments = $composeArguments + @('build', 'backend') }
    'check' { $arguments = $composeArguments + @('run', '--rm', '--no-deps', 'backend', 'python', 'scripts/check_environment.py') }
    'test' { $arguments = $composeArguments + @('run', '--rm', '--no-deps', 'backend', 'python', '-m', 'pytest', '-q') }
    'shell' { $arguments = $composeArguments + @('run', '--rm', '--no-deps', 'backend', 'bash') }
    'up' { $arguments = $composeArguments + @('up', '--build', '-d', '--wait') }
    'stop' { $arguments = $composeArguments + @('stop') }
    'status' { $arguments = $composeArguments + @('ps', '--all') }
    'logs' { $arguments = $composeArguments + @('logs', '--tail', '80', 'backend', 'worker', 'dispatcher') }
    'integration' {
        # Each invocation owns its disposable database, queue, files and loopback port.
        $testProject = 'aistool-test-' + [guid]::NewGuid().ToString('N')
        $testCompose = @('compose', '--env-file', (Join-Path $PSScriptRoot '.env.example'),
            '--file', $composePath, '-p', $testProject)
        $testSettings = @{
            TRACE_API_PORT = '0'
            TRACE_SECURE_COOKIE = 'false'
            TRACE_OLLAMA_URL = $null
            TRACE_EMBEDDING_MODEL = $null
            TRACE_CHAT_MODEL = $null
            TRACE_DAILY_MODEL_CALLS = '300'
        }
        $previousSettings = @{}
        try {
            foreach ($setting in $testSettings.Keys) {
                $previousSettings[$setting] = [Environment]::GetEnvironmentVariable($setting)
                [Environment]::SetEnvironmentVariable($setting, $testSettings[$setting])
            }
            & $dockerExecutable @testCompose up --build -d --wait
            if ($LASTEXITCODE -ne 0) { throw '测试环境启动失败。' }
            & $dockerExecutable @testCompose exec -T -e TRACE_TEST_API=http://127.0.0.1:8000 backend python -m pytest -q
            if ($LASTEXITCODE -ne 0) { throw '后端联调测试失败。' }
        } finally {
            & $dockerExecutable @testCompose down --volumes
            foreach ($setting in $previousSettings.Keys) {
                [Environment]::SetEnvironmentVariable($setting, $previousSettings[$setting])
            }
        }
        return
    }
    'lock' {
        $baseImage = 'python:3.13-slim-bookworm@sha256:f0fa218d5b06f9b9235024fa061cde2cb141f726de52134471053d2d9b5324a3'
        $arguments = @(
            'run', '--rm', '--platform', 'linux/amd64',
            '--mount', "type=bind,source=$PSScriptRoot,target=/workspace",
            '--mount', 'type=volume,source=aistool-backend-pip-cache,target=/root/.cache/pip',
            '--mount', 'type=volume,source=aistool-backend-uv-cache,target=/root/.cache/uv',
            '--workdir', '/workspace',
            $baseImage, 'python', 'scripts/lock_dependencies.py'
        )
    }
}
& $dockerExecutable @arguments
if ($LASTEXITCODE -ne 0) { throw "后端环境操作失败：$Action，退出码 $LASTEXITCODE" }
