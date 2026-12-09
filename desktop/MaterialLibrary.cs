using System.Diagnostics;
using Microsoft.Web.WebView2.Core;

namespace SpeedMesh;

internal static class MaterialLibrary
{
    internal const string LibraryUrl = "https://uchebnik.mos.ru/";

    internal static void Observe(CoreWebView2 browser, Action<bool> accessChanged)
    {
        browser.WebResourceResponseReceived += (_, args) =>
        {
            if (!Uri.TryCreate(args.Request.Uri, UriKind.Absolute, out var uri) ||
                uri.Scheme != Uri.UriSchemeHttps || uri.Host != "school.mos.ru" ||
                !uri.AbsolutePath.StartsWith("/api/lib/", StringComparison.Ordinal) ||
                !IsTeacherPage(browser.Source)) return;

            var status = args.Response.StatusCode;
            if (status == 401) accessChanged(false);
            else if (status is >= 200 and < 300 && uri.AbsolutePath == "/api/lib/cms/v4/folders") accessChanged(true);
        };
    }

    internal static bool IsTeacherPage(string address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps &&
        uri.Host == "school.mos.ru" && uri.IsDefaultPort &&
        uri.AbsolutePath.StartsWith("/spo/teacher/", StringComparison.Ordinal);

    internal static string TeacherDestination(string address)
    {
        if (!IsTeacherPage(address)) address = "https://school.mos.ru/spo/teacher/account/schedule";
        var page = new Uri(address);
        var destination = page.GetLeftPart(UriPartial.Path);
        if (page.AbsolutePath == "/spo/teacher/account/schedule")
        {
            var lesson = System.Text.RegularExpressions.Regex.Match(page.Query, @"(?:[?&])scheduleItemId=([0-9]+)(?:&|$)");
            if (lesson.Success) destination += "?scheduleItemId=" + lesson.Groups[1].Value;
        }
        return destination;
    }

    internal static void OpenInBrowser(string address) =>
        Process.Start(new ProcessStartInfo(TeacherDestination(address)) { UseShellExecute = true });
}
