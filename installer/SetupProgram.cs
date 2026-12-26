using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace StoryboardStudioSetup
{
    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm());
        }
    }

    internal sealed class SetupForm : Form
    {
        private const string StudioRepo = "sanume474/storyboard-studio";
        private const string ServerRepo = "sanume474/storyboard-studio-server";
        private const string BlenderZipUrl = "https://download.blender.org/release/Blender4.2/blender-4.2.9-windows-x64.zip";
        private const string BlenderMsiUrl = "https://download.blender.org/release/Blender4.2/blender-4.2.9-windows-x64.msi";

        private readonly CheckBox chkStudio;
        private readonly CheckBox chkServer;
        private readonly CheckBox chkBlender;
        private readonly CheckBox chkAssoc;
        private readonly CheckBox chkShortcut;
        private readonly Label lblStatus;
        private readonly ProgressBar progress;
        private readonly TextBox txtLog;
        private readonly Button btnInstall;

        public SetupForm()
        {
            Text = "Storyboard Studio セットアップ";
            ClientSize = new Size(540, 405);
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            BackColor = Color.FromArgb(24, 24, 28);
            ForeColor = Color.FromArgb(243, 244, 248);
            Font = new Font("Yu Gothic UI", 9.5f);

            var lblTitle = new Label
            {
                Text = "Storyboard Studio インストーラー",
                Font = new Font("Yu Gothic UI", 14f, FontStyle.Bold),
                Location = new Point(20, 16),
                AutoSize = true
            };
            Controls.Add(lblTitle);

            var lblSub = new Label
            {
                Text = "GitHub Pre-release からアプリを取得し、Blender 公式ポータブル版を自動導入します。",
                ForeColor = Color.FromArgb(152, 156, 168),
                Location = new Point(22, 48),
                AutoSize = true
            };
            Controls.Add(lblSub);

            chkStudio = new CheckBox
            {
                Text = "Storyboard Studio 本体（絵コンテ作成アプリ）をインストール",
                Checked = true,
                Location = new Point(24, 84),
                AutoSize = true
            };
            Controls.Add(chkStudio);

            chkServer = new CheckBox
            {
                Text = "Storyboard Studio Server（ローカル共同編集サーバー）をインストール",
                Checked = false,
                Location = new Point(24, 112),
                AutoSize = true
            };
            Controls.Add(chkServer);

            chkBlender = new CheckBox
            {
                Text = "Blender 4.2.9 LTS（blender.org 公式ポータブル版）を自動ダウンロード・配置",
                Checked = true,
                Location = new Point(24, 144),
                AutoSize = true
            };
            Controls.Add(chkBlender);

            chkAssoc = new CheckBox
            {
                Text = ".sbsx / .sbsp ファイルを Storyboard Studio に関連付ける",
                Checked = true,
                Location = new Point(24, 172),
                AutoSize = true
            };
            Controls.Add(chkAssoc);

            chkShortcut = new CheckBox
            {
                Text = "デスクトップとスタートメニューにショートカットを作成",
                Checked = true,
                Location = new Point(24, 200),
                AutoSize = true
            };
            Controls.Add(chkShortcut);

            lblStatus = new Label
            {
                Text = "待機中 — 「インストール開始」を押してください。",
                Location = new Point(24, 238),
                Size = new Size(492, 22)
            };
            Controls.Add(lblStatus);

            progress = new ProgressBar
            {
                Location = new Point(24, 264),
                Size = new Size(492, 20),
                Minimum = 0,
                Maximum = 100
            };
            Controls.Add(progress);

            txtLog = new TextBox
            {
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                BackColor = Color.FromArgb(17, 17, 20),
                ForeColor = Color.FromArgb(200, 204, 214),
                Location = new Point(24, 292),
                Size = new Size(492, 60)
            };
            Controls.Add(txtLog);

            btnInstall = new Button
            {
                Text = "インストール開始",
                BackColor = Color.FromArgb(39, 154, 241),
                ForeColor = Color.FromArgb(11, 14, 20),
                FlatStyle = FlatStyle.Flat,
                Font = new Font("Yu Gothic UI", 9.5f, FontStyle.Bold),
                Location = new Point(366, 360),
                Size = new Size(150, 32)
            };
            btnInstall.Click += async (s, e) => await RunInstallAsync();
            Controls.Add(btnInstall);
        }

        private void LogMsg(string msg, int pct = -1)
        {
            if (InvokeRequired)
            {
                Invoke(new Action(() => LogMsg(msg, pct)));
                return;
            }
            lblStatus.Text = msg;
            txtLog.AppendText(msg + Environment.NewLine);
            if (pct >= 0) progress.Value = Math.Min(100, pct);
        }

        private async Task RunInstallAsync()
        {
            if (!chkStudio.Checked && !chkServer.Checked)
            {
                MessageBox.Show("インストールするアプリを1つ以上選択してください。", "確認", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return;
            }

            btnInstall.Enabled = false;
            var localPrograms = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs");
            var studioDir = Path.Combine(localPrograms, "Storyboard Studio");
            var serverDir = Path.Combine(localPrograms, "Storyboard Studio Server");
            var tmpRoot = Path.Combine(Path.GetTempPath(), "sbs_setup_" + Guid.NewGuid().ToString("N").Substring(0, 8));
            Directory.CreateDirectory(tmpRoot);

            bool doStudio = chkStudio.Checked;
            bool doServer = chkServer.Checked;
            bool doBlender = chkBlender.Checked;
            bool doAssoc = chkAssoc.Checked;
            bool doShortcut = chkShortcut.Checked;

            try
            {
                await Task.Run(() =>
                {
                    if (doStudio)
                    {
                        LogMsg("GitHub Pre-release から Storyboard Studio を検索中…", 10);
                        var asset = FindLatestAsset(StudioRepo, @"^StoryboardStudio-win-.*\.zip$");
                        var zipPath = Path.Combine(tmpRoot, asset.Name);
                        LogMsg("Storyboard Studio " + asset.Tag + " をダウンロード中…", 20);
                        DownloadFile(asset.Url, zipPath);

                        LogMsg("Storyboard Studio を展開中…", 35);
                        CleanDirectoryPreserving(studioDir, "runtime");
                        Directory.CreateDirectory(studioDir);
                        ExtractZipOverwrite(zipPath, studioDir);

                        if (doBlender)
                        {
                            var blenderDir = Path.Combine(studioDir, "runtime", "blender");
                            var blenderExe = Path.Combine(blenderDir, "blender.exe");
                            if (!File.Exists(blenderExe))
                            {
                                var bZip = Path.Combine(tmpRoot, "blender-portable.zip");
                                try
                                {
                                    LogMsg("blender.org から Blender 4.2.9 LTS (ポータブル版) をダウンロード中…", 45);
                                    DownloadFile(BlenderZipUrl, bZip);
                                    var bTmp = Path.Combine(tmpRoot, "blender_extract");
                                    LogMsg("Blender ポータブル版を展開中…", 65);
                                    ZipFile.ExtractToDirectory(bZip, bTmp);
                                    var subDirs = Directory.GetDirectories(bTmp);
                                    Directory.CreateDirectory(Path.Combine(studioDir, "runtime"));
                                    if (subDirs.Length > 0)
                                    {
                                        Directory.Move(subDirs[0], blenderDir);
                                    }
                                }
                                catch
                                {
                                    LogMsg("ポータブル版取得に失敗したため Blender 公式インストーラー (.msi) を起動します…", 65);
                                    var bMsi = Path.Combine(tmpRoot, "blender-4.2.9-windows-x64.msi");
                                    DownloadFile(BlenderMsiUrl, bMsi);
                                    var psi = new ProcessStartInfo("msiexec.exe", "/i \"" + bMsi + "\"") { UseShellExecute = true };
                                    var p = Process.Start(psi);
                                    if (p != null) p.WaitForExit();
                                }
                            }
                            else
                            {
                                LogMsg("既存の Blender を保持しました。", 65);
                            }
                        }

                        var electronExe = Path.Combine(studioDir, "node_modules", "electron", "dist", "electron.exe");
                        if (doAssoc && File.Exists(electronExe))
                        {
                            LogMsg(".sbsx / .sbsp ファイルの関連付けを登録中…", 75);
                            RegisterFileAssociations(electronExe, studioDir);
                        }

                        if (doShortcut && File.Exists(electronExe))
                        {
                            CreateAppShortcuts("Storyboard Studio", electronExe, "\"" + studioDir + "\"", studioDir);
                        }
                    }

                    if (doServer)
                    {
                        LogMsg("GitHub Pre-release から Storyboard Studio Server を検索中…", 80);
                        var asset = FindLatestAsset(ServerRepo, @"^StoryboardStudioServer-win-.*\.zip$");
                        var zipPath = Path.Combine(tmpRoot, asset.Name);
                        LogMsg("Storyboard Studio Server " + asset.Tag + " をダウンロード中…", 86);
                        DownloadFile(asset.Url, zipPath);

                        LogMsg("Storyboard Studio Server を展開中…", 92);
                        if (Directory.Exists(serverDir)) Directory.Delete(serverDir, true);
                        Directory.CreateDirectory(serverDir);
                        ExtractZipOverwrite(zipPath, serverDir);

                        var srvElectron = Path.Combine(serverDir, "node_modules", "electron", "dist", "electron.exe");
                        if (doShortcut && File.Exists(srvElectron))
                        {
                            CreateAppShortcuts("Storyboard Studio Server", srvElectron, "\"" + serverDir + "\"", serverDir);
                        }
                    }
                });

                LogMsg("インストールが完了しました！", 100);
                MessageBox.Show("インストールが完了しました！デスクトップまたはスタートメニューから起動できます。", "完了", MessageBoxButtons.OK, MessageBoxIcon.Information);
                Close();
            }
            catch (Exception ex)
            {
                LogMsg("エラー: " + ex.Message);
                MessageBox.Show("インストールに失敗しました:\n" + ex.Message, "エラー", MessageBoxButtons.OK, MessageBoxIcon.Error);
                btnInstall.Enabled = true;
            }
            finally
            {
                try { if (Directory.Exists(tmpRoot)) Directory.Delete(tmpRoot, true); } catch { }
            }
        }

        private sealed class ReleaseAsset
        {
            public string Tag = "";
            public string Name = "";
            public string Url = "";
        }

        private static ReleaseAsset FindLatestAsset(string repo, string nameRegex)
        {
            var req = (HttpWebRequest)WebRequest.Create("https://api.github.com/repos/" + repo + "/releases?per_page=10");
            req.UserAgent = "StoryboardStudio-Setup/1.0";
            req.Accept = "application/vnd.github+json";
            string json;
            using (var resp = (HttpWebResponse)req.GetResponse())
            using (var sr = new StreamReader(resp.GetResponseStream()))
            {
                json = sr.ReadToEnd();
            }

            var tagMatches = Regex.Matches(json, "\"tag_name\"\\s*:\\s*\"([^\"]+)\"");
            var assetMatches = Regex.Matches(json, "\"name\"\\s*:\\s*\"([^\"]+)\"[\\s\\S]*?\"browser_download_url\"\\s*:\\s*\"([^\"]+)\"");
            var re = new Regex(nameRegex, RegexOptions.IgnoreCase);

            foreach (Match m in assetMatches)
            {
                var name = m.Groups[1].Value;
                var url = m.Groups[2].Value;
                if (re.IsMatch(name))
                {
                    var tag = tagMatches.Count > 0 ? tagMatches[0].Groups[1].Value : "latest";
                    return new ReleaseAsset { Tag = tag, Name = name, Url = url };
                }
            }
            throw new Exception("GitHub リポジトリ (" + repo + ") に配布ファイルが見つかりませんでした。");
        }

        private static void DownloadFile(string url, string outPath)
        {
            using (var wc = new WebClient())
            {
                wc.Headers.Add("User-Agent", "StoryboardStudio-Setup/1.0");
                wc.DownloadFile(url, outPath);
            }
        }

        private static void CleanDirectoryPreserving(string dir, string preserveSubdir)
        {
            if (!Directory.Exists(dir)) return;
            foreach (var sub in Directory.GetDirectories(dir))
            {
                if (string.Equals(Path.GetFileName(sub), preserveSubdir, StringComparison.OrdinalIgnoreCase)) continue;
                Directory.Delete(sub, true);
            }
            foreach (var file in Directory.GetFiles(dir))
            {
                File.Delete(file);
            }
        }

        private static void ExtractZipOverwrite(string zipPath, string destDir)
        {
            using (var archive = ZipFile.OpenRead(zipPath))
            {
                foreach (var entry in archive.Entries)
                {
                    var fullPath = Path.GetFullPath(Path.Combine(destDir, entry.FullName));
                    if (!fullPath.StartsWith(Path.GetFullPath(destDir), StringComparison.OrdinalIgnoreCase)) continue;
                    if (string.IsNullOrEmpty(entry.Name))
                    {
                        Directory.CreateDirectory(fullPath);
                    }
                    else
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(fullPath));
                        entry.ExtractToFile(fullPath, true);
                    }
                }
            }
        }

        private static void RegisterFileAssociations(string electronExe, string studioDir)
        {
            var cmd = "\"" + electronExe + "\" \"" + studioDir + "\" \"%1\"";
            using (var k1 = Registry.CurrentUser.CreateSubKey(@"Software\Classes\.sbsx"))
                if (k1 != null) k1.SetValue("", "StoryboardStudio.Project");
            using (var k2 = Registry.CurrentUser.CreateSubKey(@"Software\Classes\.sbsp"))
                if (k2 != null) k2.SetValue("", "StoryboardStudio.Project");
            using (var k3 = Registry.CurrentUser.CreateSubKey(@"Software\Classes\StoryboardStudio.Project"))
                if (k3 != null) k3.SetValue("", "Storyboard Studio Project");
            using (var k4 = Registry.CurrentUser.CreateSubKey(@"Software\Classes\StoryboardStudio.Project\shell\open\command"))
                if (k4 != null) k4.SetValue("", cmd);
        }

        private static void CreateAppShortcuts(string appName, string targetExe, string args, string workDir)
        {
            var desk = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
            var startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Storyboard Studio");
            Directory.CreateDirectory(startMenu);
            CreateShortcut(Path.Combine(desk, appName + ".lnk"), targetExe, args, workDir, appName);
            CreateShortcut(Path.Combine(startMenu, appName + ".lnk"), targetExe, args, workDir, appName);
        }

        private static void CreateShortcut(string lnkPath, string targetPath, string args, string workDir, string desc)
        {
            var shellType = Type.GetTypeFromProgID("WScript.Shell");
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(lnkPath);
            shortcut.TargetPath = targetPath;
            shortcut.Arguments = args;
            shortcut.WorkingDirectory = workDir;
            shortcut.Description = desc;
            shortcut.Save();
            Marshal.FinalReleaseComObject(shortcut);
            Marshal.FinalReleaseComObject(shell);
        }
    }
}
