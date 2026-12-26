# Storyboard Studio & Server — Windows Installer
# Downloads application binaries from GitHub Pre-releases and official Blender 4.2.9 LTS directly from blender.org.

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$StudioRepo = 'sanume474/storyboard-studio'
$ServerRepo = 'sanume474/storyboard-studio-server'
$BlenderZipUrl = 'https://download.blender.org/release/Blender4.2/blender-4.2.9-windows-x64.zip'
$BlenderMsiUrl = 'https://download.blender.org/release/Blender4.2/blender-4.2.9-windows-x64.msi'

$DefaultStudioDir = Join-Path $env:LOCALAPPDATA 'Programs\Storyboard Studio'
$DefaultServerDir = Join-Path $env:LOCALAPPDATA 'Programs\Storyboard Studio Server'

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Storyboard Studio セットアップ'
$form.Size = New-Object System.Drawing.Size(560, 440)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.BackColor = [System.Drawing.Color]::FromArgb(24, 24, 28)
$form.ForeColor = [System.Drawing.Color]::FromArgb(243, 244, 248)
$form.Font = New-Object System.Drawing.Font('Yu Gothic UI', 9.5)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = 'Storyboard Studio インストーラー'
$lblTitle.Font = New-Object System.Drawing.Font('Yu Gothic UI', 14, [System.Drawing.FontStyle]::Bold)
$lblTitle.Location = New-Object System.Drawing.Point(20, 16)
$lblTitle.AutoSize = $true
$form.Controls.Add($lblTitle)

$lblSub = New-Object System.Windows.Forms.Label
$lblSub.Text = 'GitHub Pre-release からアプリを取得し、Blender 公式ポータブル版を自動導入します。'
$lblSub.ForeColor = [System.Drawing.Color]::FromArgb(152, 156, 168)
$lblSub.Location = New-Object System.Drawing.Point(22, 48)
$lblSub.AutoSize = $true
$form.Controls.Add($lblSub)

$chkStudio = New-Object System.Windows.Forms.CheckBox
$chkStudio.Text = 'Storyboard Studio 本体（絵コンテ作成アプリ）をインストール'
$chkStudio.Checked = $true
$chkStudio.Location = New-Object System.Drawing.Point(24, 86)
$chkStudio.AutoSize = $true
$form.Controls.Add($chkStudio)

$chkServer = New-Object System.Windows.Forms.CheckBox
$chkServer.Text = 'Storyboard Studio Server（ローカル共同編集サーバー）をインストール'
$chkServer.Checked = $false
$chkServer.Location = New-Object System.Drawing.Point(24, 114)
$chkServer.AutoSize = $true
$form.Controls.Add($chkServer)

$chkBlender = New-Object System.Windows.Forms.CheckBox
$chkBlender.Text = 'Blender 4.2.9 LTS（blender.org 公式ポータブル版）を自動ダウンロード・配置'
$chkBlender.Checked = $true
$chkBlender.Location = New-Object System.Drawing.Point(24, 146)
$chkBlender.AutoSize = $true
$form.Controls.Add($chkBlender)

$chkAssoc = New-Object System.Windows.Forms.CheckBox
$chkAssoc.Text = '.sbsx / .sbsp ファイルを Storyboard Studio に関連付ける'
$chkAssoc.Checked = $true
$chkAssoc.Location = New-Object System.Drawing.Point(24, 174)
$chkAssoc.AutoSize = $true
$form.Controls.Add($chkAssoc)

$chkShortcut = New-Object System.Windows.Forms.CheckBox
$chkShortcut.Text = 'デスクトップとスタートメニューにショートカットを作成'
$chkShortcut.Checked = $true
$chkShortcut.Location = New-Object System.Drawing.Point(24, 202)
$chkShortcut.AutoSize = $true
$form.Controls.Add($chkShortcut)

$lblStatus = New-Object System.Windows.Forms.Label
$lblStatus.Text = '待機中 — 「インストール開始」を押してください。'
$lblStatus.Location = New-Object System.Drawing.Point(24, 242)
$lblStatus.Size = New-Object System.Drawing.Size(500, 22)
$form.Controls.Add($lblStatus)

$progress = New-Object System.Windows.Forms.ProgressBar
$progress.Location = New-Object System.Drawing.Point(24, 268)
$progress.Size = New-Object System.Drawing.Size(496, 20)
$progress.Minimum = 0
$progress.Maximum = 100
$form.Controls.Add($progress)

$txtLog = New-Object System.Windows.Forms.TextBox
$txtLog.Multiline = $true
$txtLog.ReadOnly = $true
$txtLog.ScrollBars = 'Vertical'
$txtLog.BackColor = [System.Drawing.Color]::FromArgb(17, 17, 20)
$txtLog.ForeColor = [System.Drawing.Color]::FromArgb(200, 204, 214)
$txtLog.Location = New-Object System.Drawing.Point(24, 296)
$txtLog.Size = New-Object System.Drawing.Size(496, 56)
$form.Controls.Add($txtLog)

$btnInstall = New-Object System.Windows.Forms.Button
$btnInstall.Text = 'インストール開始'
$btnInstall.BackColor = [System.Drawing.Color]::FromArgb(39, 154, 241)
$btnInstall.ForeColor = [System.Drawing.Color]::FromArgb(11, 14, 20)
$btnInstall.FlatStyle = 'Flat'
$btnInstall.Font = New-Object System.Drawing.Font('Yu Gothic UI', 9.5, [System.Drawing.FontStyle]::Bold)
$btnInstall.Location = New-Object System.Drawing.Point(370, 362)
$btnInstall.Size = New-Object System.Drawing.Size(150, 32)
$form.Controls.Add($btnInstall)

function Log-Msg([string]$msg, [int]$pct = -1) {
  $lblStatus.Text = $msg
  $txtLog.AppendText("$msg`r`n")
  if ($pct -ge 0) { $progress.Value = [Math]::Min(100, $pct) }
  [System.Windows.Forms.Application]::DoEvents()
}

function Get-LatestReleaseAssetUrl([string]$repo, [string]$pattern) {
  $headers = @{ 'User-Agent' = 'StoryboardStudio-Installer/1.0'; Accept = 'application/vnd.github+json' }
  $releases = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/releases?per_page=10" -Headers $headers
  foreach ($rel in $releases) {
    if ($rel.draft) { continue }
    foreach ($asset in $rel.assets) {
      if ($asset.name -like $pattern) {
        return @{ tag = $rel.tag_name; url = $asset.browser_download_url; name = $asset.name }
      }
    }
  }
  throw "GitHub リポジトリ ($repo) に配布ファイル ($pattern) が見つかりませんでした。"
}

function Download-File([string]$url, [string]$outPath) {
  $wc = New-Object System.Net.WebClient
  $wc.Headers.Add('User-Agent', 'StoryboardStudio-Installer/1.0')
  $wc.DownloadFile($url, $outPath)
}

function New-Shortcut([string]$lnkPath, [string]$targetPath, [string]$args, [string]$workDir, [string]$desc) {
  $sh = New-Object -ComObject WScript.Shell
  $sc = $sh.CreateShortcut($lnkPath)
  $sc.TargetPath = $targetPath
  $sc.Arguments = $args
  $sc.WorkingDirectory = $workDir
  $sc.Description = $desc
  $sc.Save()
}

$btnInstall.Add_Click({
  if (-not $chkStudio.Checked -and -not $chkServer.Checked) {
    [System.Windows.Forms.MessageBox]::Show('インストールするアプリを1つ以上選択してください。', '確認')
    return
  }
  $btnInstall.Enabled = $false
  $tmpRoot = Join-Path $env:TEMP ("sbs_setup_" + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Path $tmpRoot -Force | Out-Null

  try {
    if ($chkStudio.Checked) {
      Log-Msg 'GitHub Pre-release から Storyboard Studio を検索中…' 10
      $info = Get-LatestReleaseAssetUrl $StudioRepo 'StoryboardStudio-win-*.zip'
      $zipPath = Join-Path $tmpRoot $info.name
      Log-Msg "Storyboard Studio $($info.tag) をダウンロード中…" 20
      Download-File $info.url $zipPath

      Log-Msg 'Storyboard Studio を展開中…' 35
      if (Test-Path $DefaultStudioDir) {
        # Preserve runtime\blender if already present
        Get-ChildItem -Path $DefaultStudioDir -Exclude 'runtime' | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
      }
      New-Item -ItemType Directory -Path $DefaultStudioDir -Force | Out-Null
      [System.IO.Compression.ZipFile]::ExtractToDirectory($zipPath, $DefaultStudioDir, $true)

      if ($chkBlender.Checked) {
        $blenderDir = Join-Path $DefaultStudioDir 'runtime\blender'
        $blenderExe = Join-Path $blenderDir 'blender.exe'
        if (-not (Test-Path $blenderExe)) {
          $bZip = Join-Path $tmpRoot 'blender-portable.zip'
          try {
            Log-Msg 'blender.org から Blender 4.2.9 LTS (ポータブル版) をダウンロード中…' 45
            Download-File $BlenderZipUrl $bZip
            $bTmp = Join-Path $tmpRoot 'blender_extract'
            Log-Msg 'Blender ポータブル版を展開中…' 65
            [System.IO.Compression.ZipFile]::ExtractToDirectory($bZip, $bTmp)
            $inner = Get-ChildItem -Path $bTmp -Directory | Select-Object -First 1
            New-Item -ItemType Directory -Path (Split-Path $blenderDir -Parent) -Force | Out-Null
            if ($inner) {
              Move-Item -Path $inner.FullName -Destination $blenderDir -Force
            }
          } catch {
            Log-Msg 'ポータブル版取得に失敗したため Blender 公式インストーラー (.msi) を起動します…' 65
            $bMsi = Join-Path $tmpRoot 'blender-4.2.9-windows-x64.msi'
            Download-File $BlenderMsiUrl $bMsi
            Start-Process -FilePath 'msiexec.exe' -ArgumentList "/i `"$bMsi`"" -Wait
          }
        } else {
          Log-Msg '既存の Blender を保持しました。' 65
        }
      }

      $electronExe = Join-Path $DefaultStudioDir 'node_modules\electron\dist\electron.exe'
      if ($chkAssoc.Checked -and (Test-Path $electronExe)) {
        Log-Msg '.sbsx / .sbsp ファイルの関連付けを登録中…' 75
        $cmd = "`"$electronExe`" `"$DefaultStudioDir`" `"%1`""
        New-Item -Path 'HKCU:\Software\Classes\.sbsx' -Force | Out-Null
        Set-ItemProperty -Path 'HKCU:\Software\Classes\.sbsx' -Name '(default)' -Value 'StoryboardStudio.Project'
        New-Item -Path 'HKCU:\Software\Classes\.sbsp' -Force | Out-Null
        Set-ItemProperty -Path 'HKCU:\Software\Classes\.sbsp' -Name '(default)' -Value 'StoryboardStudio.Project'
        New-Item -Path 'HKCU:\Software\Classes\StoryboardStudio.Project\shell\open\command' -Force | Out-Null
        Set-ItemProperty -Path 'HKCU:\Software\Classes\StoryboardStudio.Project' -Name '(default)' -Value 'Storyboard Studio Project'
        Set-ItemProperty -Path 'HKCU:\Software\Classes\StoryboardStudio.Project\shell\open\command' -Name '(default)' -Value $cmd
      }

      if ($chkShortcut.Checked -and (Test-Path $electronExe)) {
        $desk = [Environment]::GetFolderPath('Desktop')
        $startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Storyboard Studio'
        New-Item -ItemType Directory -Path $startMenu -Force | Out-Null
        New-Shortcut (Join-Path $desk 'Storyboard Studio.lnk') $electronExe "`"$DefaultStudioDir`"" $DefaultStudioDir 'Storyboard Studio'
        New-Shortcut (Join-Path $startMenu 'Storyboard Studio.lnk') $electronExe "`"$DefaultStudioDir`"" $DefaultStudioDir 'Storyboard Studio'
      }
    }

    if ($chkServer.Checked) {
      Log-Msg 'GitHub Pre-release から Storyboard Studio Server を検索中…' 80
      $sInfo = Get-LatestReleaseAssetUrl $ServerRepo 'StoryboardStudioServer-win-*.zip'
      $sZip = Join-Path $tmpRoot $sInfo.name
      Log-Msg "Storyboard Studio Server $($sInfo.tag) をダウンロード中…" 86
      Download-File $sInfo.url $sZip

      Log-Msg 'Storyboard Studio Server を展開中…' 92
      if (Test-Path $DefaultServerDir) {
        Remove-Item -Path $DefaultServerDir -Recurse -Force -ErrorAction SilentlyContinue
      }
      New-Item -ItemType Directory -Path $DefaultServerDir -Force | Out-Null
      [System.IO.Compression.ZipFile]::ExtractToDirectory($sZip, $DefaultServerDir, $true)

      $srvElectron = Join-Path $DefaultServerDir 'node_modules\electron\dist\electron.exe'
      if ($chkShortcut.Checked -and (Test-Path $srvElectron)) {
        $desk = [Environment]::GetFolderPath('Desktop')
        $startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Storyboard Studio'
        New-Item -ItemType Directory -Path $startMenu -Force | Out-Null
        New-Shortcut (Join-Path $desk 'Storyboard Studio Server.lnk') $srvElectron "`"$DefaultServerDir`"" $DefaultServerDir 'Storyboard Studio Server'
        New-Shortcut (Join-Path $startMenu 'Storyboard Studio Server.lnk') $srvElectron "`"$DefaultServerDir`"" $DefaultServerDir 'Storyboard Studio Server'
      }
    }

    Log-Msg 'インストールが完了しました！' 100
    [System.Windows.Forms.MessageBox]::Show('インストールが完了しました！デスクトップまたはスタートメニューから起動できます。', '完了')
    $form.Close()
  } catch {
    Log-Msg ("エラー: " + $_.Exception.Message)
    [System.Windows.Forms.MessageBox]::Show("インストールに失敗しました:`n$($_.Exception.Message)", 'エラー')
    $btnInstall.Enabled = $true
  } finally {
    Remove-Item -Path $tmpRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
})

[void]$form.ShowDialog()
