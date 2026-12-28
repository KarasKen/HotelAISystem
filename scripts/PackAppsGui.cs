using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Windows.Forms;

internal static class PackAppsGui
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new PackForm());
    }
}

internal sealed class PackForm : Form
{
    private readonly RadioButton pc = new RadioButton();
    private readonly RadioButton mobile = new RadioButton();
    private readonly RadioButton both = new RadioButton();
    private readonly TextBox api = new TextBox();
    private readonly Button start = new Button();

    public PackForm()
    {
        Text = "酒店服务平台 · 一键打包";
        Width = 520;
        Height = 340;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Microsoft YaHei UI", 10F);

        var title = new Label
        {
            Text = "请选择要打包的 App",
            Left = 24,
            Top = 20,
            Width = 450,
            Height = 28,
        };

        pc.Text = "PC 端 Windows 安装包";
        pc.Left = 36;
        pc.Top = 60;
        pc.Width = 420;
        pc.Checked = true;

        mobile.Text = "移动端 Android 安装包";
        mobile.Left = 36;
        mobile.Top = 92;
        mobile.Width = 420;

        both.Text = "两端都打包";
        both.Left = 36;
        both.Top = 124;
        both.Width = 420;

        var apiLabel = new Label
        {
            Text = "服务器地址（实机请填电脑局域网地址）",
            Left = 24,
            Top = 168,
            Width = 450,
            Height = 24,
        };

        api.Left = 24;
        api.Top = 196;
        api.Width = 456;
        api.Text = DetectApiUrl();

        start.Text = "开始打包";
        start.Left = 24;
        start.Top = 244;
        start.Width = 456;
        start.Height = 36;
        start.Click += StartPack;

        Controls.Add(title);
        Controls.Add(pc);
        Controls.Add(mobile);
        Controls.Add(both);
        Controls.Add(apiLabel);
        Controls.Add(api);
        Controls.Add(start);
    }

    private void StartPack(object sender, EventArgs e)
    {
        string target = both.Checked ? "both" : mobile.Checked ? "mobile" : "pc";
        string script = FindPackScript();
        if (script == null)
        {
            MessageBox.Show("找不到 Project\\scripts\\pack-apps.ps1", "一键打包", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }

        var psi = new ProcessStartInfo
        {
            FileName = "powershell.exe",
            Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\" -Target " + target + " -ApiBaseUrl \"" + api.Text.Trim() + "\"",
            UseShellExecute = true,
            WorkingDirectory = Path.GetDirectoryName(Path.GetDirectoryName(script)),
        };
        Process.Start(psi);
        Close();
    }

    private static string FindPackScript()
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string[] candidates =
        {
            Path.Combine(baseDir, "Project", "scripts", "pack-apps.ps1"),
            Path.Combine(baseDir, "scripts", "pack-apps.ps1"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "Project", "scripts", "pack-apps.ps1")),
        };
        foreach (string path in candidates)
        {
            if (File.Exists(path)) return path;
        }
        return null;
    }

    private static string DetectApiUrl()
    {
        try
        {
            foreach (NetworkInterface nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.OperationalStatus != OperationalStatus.Up) continue;
                if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (UnicastIPAddressInformation addr in nic.GetIPProperties().UnicastAddresses)
                {
                    if (addr.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    string ip = addr.Address.ToString();
                    if (ip.StartsWith("192.168.") || ip.StartsWith("10.") || IsPrivate172(ip))
                    {
                        return "http://" + ip + ":3000";
                    }
                }
            }
        }
        catch
        {
        }
        return "http://127.0.0.1:3000";
    }

    private static bool IsPrivate172(string ip)
    {
        if (!ip.StartsWith("172.")) return false;
        string[] parts = ip.Split('.');
        int second;
        return parts.Length > 1 && int.TryParse(parts[1], out second) && second >= 16 && second <= 31;
    }
}
