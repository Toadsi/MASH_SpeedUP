using System.IO.Compression;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SpeedMesh;
internal static class SmokeTest
{
    private const string ScheduleUrl = "https://school.mos.ru/spo/teacher/account/schedule";
    private const string JournalUrl = "https://school.mos.ru/spo/teacher/study-process/journal/my/1";

    [STAThread]
    internal static int Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var code = 1;
        using var window = new Form { ShowInTaskbar = false, Opacity = 0, Width = 1200, Height = 800 };
        window.Shown += async (_, _) =>
        {
            try
            {
                await Run(window, args).WaitAsync(TimeSpan.FromSeconds(60));
                Console.WriteLine("PASS: dock sits alongside MESH; settings, Word processing, grading, homework and library authentication recovery responded in WebView2.");
                code = 0;
            }
            catch (Exception error) { Console.Error.WriteLine(error); }
            finally { window.Close(); }
        };
        Application.Run(window);
        return code;
    }

    private static async Task Run(Form window, string[] args)
    {
        var directory = Path.Combine(Path.GetTempPath(), "speedmesh-native-smoke-" + Guid.NewGuid().ToString("N"));
        var bundle = ExtensionBundle.Extract(directory);
        if (!bundle.Changed || ExtensionBundle.Extract(directory).Changed) throw new Exception("Extension assets were not extracted idempotently.");
        var edgeProfile = Path.Combine(directory, "Browser Profile");
        var edgeStart = EdgeMode.StartInfo("msedge.exe", edgeProfile, bundle.Directory,
            ScheduleUrl + "?scheduleItemId=201&sessionId=private&homework=new");
        if (!edgeStart.ArgumentList.SequenceEqual([
            "--user-data-dir=" + edgeProfile, "--load-extension=" + bundle.Directory, "--no-first-run", "--new-window",
            ScheduleUrl + "?scheduleItemId=201"])) throw new Exception("Edge must launch with a separate profile and a reusable lesson URL.");
        if (MaterialLibrary.TeacherDestination("https://other.example/spo/teacher/") != ScheduleUrl)
            throw new Exception("The external browser should only receive an official MESH destination.");
        VerifyWordPlan(directory);
        var options = new CoreWebView2EnvironmentOptions { AreBrowserExtensionsEnabled = true };
        var environment = await CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(directory, "Profile"), options: options);
        using var workspace = new WorkspaceDock();
        using var page = new WebView2 { Dock = DockStyle.Fill };
        window.Controls.AddRange([page, workspace]);
        await page.EnsureCoreWebView2Async(environment);
        var extension = await page.CoreWebView2.Profile.AddBrowserExtensionAsync(bundle.Directory);
        await workspace.InitializeAsync(environment, extension.Id);
        var settings = workspace.Browser;
        if (args is [var program, var curriculum]) await VerifyPdfWorkspace(workspace, program, curriculum);
        var observer = new List<string>();
        var libraryAccess = new List<bool>();
        MaterialLibrary.Observe(page.CoreWebView2, libraryAccess.Add);
        const string library = "https://school.mos.ru/api/lib/cms/v4/folders";
        var libraryStatus = 401;
        page.CoreWebView2.AddWebResourceRequestedFilter(library, CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.Document);
        page.CoreWebView2.AddWebResourceRequestedFilter("https://school.mos.ru/spo/teacher/*", CoreWebView2WebResourceContext.Document, CoreWebView2WebResourceRequestSourceKinds.Document);
        page.CoreWebView2.WebResourceRequested += (_, args) =>
        {
            if (args.Request.Uri == library)
            {
                args.Response = environment.CreateWebResourceResponse(new MemoryStream("[]"u8.ToArray()), libraryStatus,
                    libraryStatus == 401 ? "Unauthorized" : "OK", "Content-Type: application/json");
                return;
            }
            var html = args.Request.Uri == JournalUrl
                ? """<table><tr><td><div data-test-id="markCell-101_201_55" data-disabled-by="NOT_DISABLED"></div></td><td>4,40</td></tr></table>"""
                : """<h1>Mock schedule</h1><div data-test-id="scheduleHeaderPopperDateLeftOn">07 - 13 декабря 2026 года</div><div data-test-id="scheduleDay-4-Card-201"><span>09:00 - 09:45</span><span data-test-id="undefined-TooltipContainer">ДУП.03 Дисциплина Группа 1</span><span data-test-id="buttonToLesson">К занятию</span></div>""";
            var stream = new MemoryStream(Encoding.UTF8.GetBytes("<!doctype html><meta charset='utf-8'>" + html));
            args.Response = environment.CreateWebResourceResponse(stream, 200, "OK", "Content-Type: text/html; charset=utf-8");
            observer.Add(args.Request.Uri);
        };

        workspace.Open("settings");
        await Until(settings, "document.body.classList.contains('desktop') && document.getElementById('autoGrader').checked");
        await Navigate(page, JournalUrl);
        await Until(page, "document.querySelector('.mesh-phantom-grade') !== null");
        await settings.ExecuteScriptAsync("document.getElementById('autoGrader').click()");
        await Until(page, "document.querySelector('.mesh-phantom-grade') === null");
        await settings.ExecuteScriptAsync("document.getElementById('autoGrader').click()");
        await Until(page, "document.querySelector('.mesh-phantom-grade') !== null");

        await Navigate(page, ScheduleUrl);
        await VerifyWorkspace(window, page, workspace, Path.Combine(directory, "working-program.docx"));
        workspace.Open("settings");
        await Until(settings, "document.body.classList.contains('desktop') && document.getElementById('autoGrader').checked");
        await settings.ExecuteScriptAsync("document.getElementById('homeworkAssignmentMode').click()");
        await Until(page, "getComputedStyle(document.querySelector('#mesh-assignment-panel')).display === 'flex'");
        await page.ExecuteScriptAsync("document.querySelector('[data-test-id^=\"scheduleDay-\"] span').click()");
        await Until(page, "document.getElementById('mesh-assignment-homework').disabled && !document.getElementById('mesh-assignment-description-group').hidden");
        await settings.ExecuteScriptAsync("document.getElementById('assignmentDescription').value = 'Тестовое задание'; document.getElementById('saveAssignmentDescription').click()");
        await Until(page, "!document.getElementById('mesh-assignment-homework').disabled");
        await Until(page, "document.getElementById('mesh-assignment-description').value === 'Тестовое задание'");
        await settings.ExecuteScriptAsync("document.getElementById('homeworkMode').click()");
        await Until(page, "getComputedStyle(document.querySelector('#mesh-homework-panel')).display === 'flex' && getComputedStyle(document.querySelector('#mesh-assignment-panel')).display === 'none'");
        await Navigate(settings, $"chrome-extension://{extension.Id}/popup.html?desktop=1");
        await Until(settings, "document.getElementById('homeworkMode').checked && !document.getElementById('homeworkAssignmentMode').checked && document.getElementById('assignmentDescription').value === 'Тестовое задание'");
        await page.ExecuteScriptAsync($"fetch('{library}', {{ cache: 'no-store' }}).then(r=>document.body.dataset.libraryStatus=r.status); void 0;");
        await Until(page, "document.body.dataset.libraryStatus === '401'");
        libraryStatus = 200;
        await page.ExecuteScriptAsync($"fetch('{library}', {{ cache: 'no-store' }}).then(r=>document.body.dataset.libraryStatus=r.status); void 0;");
        await Until(page, "document.body.dataset.libraryStatus === '200'");
        if (!libraryAccess.SequenceEqual([false, true])) throw new Exception("Library failure and recovery were not observed.");
        if (observer.Count != 2) throw new Exception("Both fixture pages must be intercepted exactly once.");
    }

    private static async Task VerifyPdfWorkspace(WorkspaceDock workspace, string program, string curriculum)
    {
        workspace.Open("ktp-pdf");
        var browser = workspace.Browser;
        await Until(browser, "document.querySelector('#mode').value === 'ktp-pdf'");
        var files = JsonSerializer.Serialize(new[] { Convert.ToBase64String(await File.ReadAllBytesAsync(program)),
            Convert.ToBase64String(await File.ReadAllBytesAsync(curriculum)) });
        // This uses the normal form and bridge while keeping the PDF paths local to the smoke runner.
        await browser.ExecuteScriptAsync($$"""
            var pdfs = {{files}};
            for (const [index, field] of ['first','second'].entries()) {
                const bytes = Uint8Array.from(atob(pdfs[index]), char => char.charCodeAt(0));
                const transfer = new DataTransfer();
                transfer.items.add(new File([bytes], index === 0 ? 'program.pdf' : {{JsonSerializer.Serialize(Path.GetFileName(curriculum))}}, {type:'application/pdf'}));
                document.getElementById(field).files = transfer.files;
            }
            document.querySelector('#run').click();
            """);
        await Until(browser, "!document.querySelector('#output').hidden && document.querySelector('#discipline').options.length > 0");
        await Until(browser, "document.querySelector('#specialty').value.length > 0 && document.querySelectorAll('#preview tbody tr').length > 0");
        Console.WriteLine("PASS: the PDF import workspace read two real documents and rendered disciplines, metadata and lesson rows.");
    }

    private static async Task VerifyWorkspace(Form window, WebView2 page, WorkspaceDock workspace, string wordPath)
    {
        workspace.Open("workflows");
        var browser = workspace.Browser;
        await Until(browser, "Boolean(document.getElementById('workflow') && window.chrome?.webview)");
        await Until(page, "!document.querySelector('#speedmesh-open-workflows, #speedmesh-workspace-drawer')");
        if (!workspace.Visible || page.Right != workspace.Left) throw new Exception("Workspace must share the width with MESH.");
        var base64 = JsonSerializer.Serialize(Convert.ToBase64String(await File.ReadAllBytesAsync(wordPath)));
        var source = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "mesh_export", "ктп", "import_docx_ktp.py");
        var mode = File.Exists(source) ? "word" : "word-native";
        await browser.ExecuteScriptAsync($$"""
            document.querySelector('#mode').value = '{{mode}}';
            document.querySelector('#mode').dispatchEvent(new Event('change'));
            const sample = new DataTransfer();
            sample.items.add(new File([Uint8Array.from(atob({{base64}}), c => c.charCodeAt(0))], 'test.docx'));
            document.querySelector('#first').files = sample.files;
            document.querySelector('#workflow').requestSubmit();
            """);
        for (var count = 0; count < 80; count++)
        {
            var result = await browser.ExecuteScriptAsync("document.querySelector('#preview').textContent + ' / ' + document.querySelector('#status').textContent");
            if (JsonSerializer.Deserialize<string>(result)?.Contains("Сортировка вставками") == true) break;
            if (count == 79) throw new Exception("The workspace preview did not render: " + result);
            await Task.Delay(100);
        }
        await browser.ExecuteScriptAsync("document.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape'}))");
        for (var count = 0; workspace.Visible && count < 20; count++) await Task.Delay(100);
        if (workspace.Visible || page.Width != window.ClientSize.Width) throw new Exception("Closing the workspace must restore the full page width.");
    }

    private static void VerifyWordPlan(string directory)
    {
        var wordPath = Path.Combine(directory, "working-program.docx");
        using (var archive = ZipFile.Open(wordPath, ZipArchiveMode.Create))
        using (var writer = new StreamWriter(archive.CreateEntry("word/document.xml").Open()))
        {
            static string Row(params string[] cells) =>
                "<w:tr>" + string.Concat(cells.Select(cell => $"<w:tc><w:p><w:r><w:t>{cell}</w:t></w:r></w:p></w:tc>")) + "</w:tr>";
            writer.Write("<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body><w:tbl>" +
                Row("Тема 1.2. Алгоритмы", "", "Содержание", "") +
                Row("", "", "Методы сортировки", "2") +
                Row("", "", "Практические занятия", "") +
                Row("", "", "Сортировка вставками", "3") +
                Row("", "", "Сортировка выбором", "") +
                "</w:tbl></w:body></w:document>");
        }
        var lessons = WordPlan.Read(wordPath);
        var expected = new PlanLesson[]
        {
            new("Алгоритмы", "Методы сортировки", "Теория", 2),
            new("Алгоритмы", "Сортировка вставками", "Практика", 3),
            new("Алгоритмы", "Сортировка выбором", "Практика", null),
        };
        if (!lessons.SequenceEqual(expected)) throw new Exception("The Word program did not preserve topics, types, and hours.");
        var csvPath = Path.Combine(directory, "plan.csv");
        WordPlan.SaveCsv(csvPath, lessons);
        if (!File.ReadAllText(csvPath).Contains("\"Алгоритмы\";\"Сортировка вставками\";\"Практика\";3"))
            throw new Exception("The thematic plan CSV did not contain the expected exercise.");
    }

    private static async Task Navigate(WebView2 view, string url)
    {
        var result = new TaskCompletionSource<CoreWebView2NavigationCompletedEventArgs>();
        EventHandler<CoreWebView2NavigationCompletedEventArgs> listener = (_, args) => result.TrySetResult(args);
        view.CoreWebView2.NavigationCompleted += listener;
        try
        {
            view.CoreWebView2.Navigate(url);
            var completed = await result.Task.WaitAsync(TimeSpan.FromSeconds(8));
            if (!completed.IsSuccess) throw new Exception($"Navigation failed: {url}: {completed.WebErrorStatus}.");
        }
        finally { view.CoreWebView2.NavigationCompleted -= listener; }
    }

    private static async Task Until(WebView2 view, string condition)
    {
        for (var count = 0; count < 55; count++)
        {
            if (await view.ExecuteScriptAsync($"Boolean({condition})") == "true") return;
            await Task.Delay(125);
        }
        throw new Exception("UI condition did not hold: " + condition);
    }
}
