using System.Diagnostics;
using Microsoft.Win32;

namespace SpeedMesh;

internal static class EdgeMode
{
    internal static void Open(string address)
    {
        var executable = FindEdge() ?? throw new FileNotFoundException("Не найден Microsoft Edge.");
        var directory = ExtensionBundle.DataDirectory;
        var (extension, _) = ExtensionBundle.Extract(directory);
        Process.Start(StartInfo(executable, Path.Combine(directory, "EdgeProfile"), extension, address));
    }

    internal static ProcessStartInfo StartInfo(string executable, string profile, string extension, string address)
    {
        var start = new ProcessStartInfo(executable) { UseShellExecute = false };
        start.ArgumentList.Add("--user-data-dir=" + profile);
        start.ArgumentList.Add("--load-extension=" + extension);
        start.ArgumentList.Add("--no-first-run");
        start.ArgumentList.Add("--new-window");
        start.ArgumentList.Add(MaterialLibrary.TeacherDestination(address));
        return start;
    }

    private static string? FindEdge()
    {
        const string appPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe";
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using var key = hive.OpenSubKey(appPath);
            if (key?.GetValue(null) is string executable && File.Exists(executable)) return executable;
        }

        foreach (var folder in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles,
            Environment.SpecialFolder.LocalApplicationData })
        {
            var root = Environment.GetFolderPath(folder);
            if (root.Length == 0) continue;
            var executable = Path.Combine(root, "Microsoft", "Edge", "Application", "msedge.exe");
            if (File.Exists(executable)) return executable;
        }
        return null;
    }
}
