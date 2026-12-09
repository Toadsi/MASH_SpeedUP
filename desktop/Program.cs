using System.Reflection;
using System.Diagnostics;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace SpeedMesh;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        var launcher = Path.GetFileNameWithoutExtension(Environment.ProcessPath);
        if (args is ["--edge"] || string.Equals(launcher, "SpeedMesh-Edge", StringComparison.OrdinalIgnoreCase))
        {
            try { EdgeMode.Open(""); }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
            {
                MessageBox.Show($"Не удалось открыть speedМЭШ в Edge.\n\n{error.Message}", "speedМЭШ",
                    MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            return;
        }
        Application.Run(new MeshWindow());
    }
}

internal sealed class MeshWindow : Form
{
    private const string Teacher = "https://school.mos.ru/spo/teacher/";
    internal const string NewPlanUrl = Teacher + "study-process/planning/programs/new";
    private static readonly JsonSerializerOptions BrowserJson = new(JsonSerializerDefaults.Web);
    private readonly WebView2 page = new() { Dock = DockStyle.Fill };
    private readonly ToolStrip navigation = new() { GripStyle = ToolStripGripStyle.Hidden, Enabled = false };
    private readonly ToolStripButton back, forward;
    private readonly ToolStripButton updates;
    private readonly ToolStripStatusLabel status = new("Запускаю speedМЭШ…");
    private readonly ToolStripStatusLabel openInBrowser = new("Открыть speedМЭШ в Edge") { IsLink = true, Visible = false };
    private readonly WorkspaceDock workspace = new();
    private CoreWebView2Environment? environment;
    private bool libraryDenied;
    private bool checkingUpdate;
    private bool creatingDraft;
    private SpeedMeshRelease? pendingRelease;

    internal MeshWindow()
    {
        Text = "speedМЭШ";
        if (Environment.ProcessPath is { } path) Icon = System.Drawing.Icon.ExtractAssociatedIcon(path);
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1360, 940);
        MinimumSize = new Size(800, 620);
        navigation.Padding = new Padding(8, 4, 8, 4);
        navigation.Font = new Font("Segoe UI", 10);
        back = AddButton("←", "Назад", () => page.GoBack());
        forward = AddButton("→", "Вперёд", () => page.GoForward());
        AddButton("↻", "Обновить (F5)", () => page.Reload());
        navigation.Items.Add(new ToolStripSeparator());
        AddButton("Кабинет", "Рабочий стол преподавателя", () => GoTo("account/desktop"));
        AddButton("Расписание", "Моё расписание", () => GoTo("account/schedule"));
        AddButton("Журнал", "Мои группы", () => GoTo("study-process/journal/my"));
        var homework = new ToolStripSplitButton("Домашние задания") { Padding = new Padding(8, 4, 8, 4) };
        homework.ButtonClick += (_, _) => GoTo("study-process/home-tasks");
        homework.DropDownItems.Add("Библиотека МЭШ", null, async (_, _) => await OpenLibraryAsync());
        homework.DropDownItems.Add("Открыть текущую страницу в браузере", null, (_, _) => OpenCurrentInBrowser());
        navigation.Items.Add(homework);
        var planning = new ToolStripDropDownButton("КТП") { Padding = new Padding(8, 4, 8, 4) };
        planning.DropDownItems.Add("Создать КТП из PDF", null, (_, _) => OpenPanel("ktp-pdf"));
        planning.DropDownItems.Add("Тематическое планирование МЭШ", null, (_, _) => GoTo("study-process/planning"));
        planning.DropDownItems.Add("Открыть рабочую программу Word", null, (_, _) => OpenPanel("word-native"));
        navigation.Items.Add(planning);
        AddButton("Настройки speedМЭШ", "Оценки, материалы и домашние задания", () => OpenPanel("settings"))
            .Alignment = ToolStripItemAlignment.Right;
        AddButton("Сценарии", "Инструменты из mesh_export", () => OpenPanel("workflows"))
            .Alignment = ToolStripItemAlignment.Right;
        AddButton("Edge", "Открыть эту страницу в speedМЭШ на полном Microsoft Edge", OpenInEdge)
            .Alignment = ToolStripItemAlignment.Right;
        updates = AddButton("Обновления", "Проверить обновления speedМЭШ", async () => await CheckUpdatesAsync(true));
        updates.Alignment = ToolStripItemAlignment.Right;

        var statusBar = new StatusStrip { SizingGrip = false };
        statusBar.Items.Add(status);
        statusBar.Items.Add(openInBrowser);
        openInBrowser.Click += (_, _) => OpenInEdge();
        Controls.Add(page);
        Controls.Add(workspace);
        Controls.Add(statusBar);
        Controls.Add(navigation);
        workspace.RouteRequested += GoTo;
        workspace.DraftRequested += async draft => await CreateDraftAsync(draft);
        Shown += async (_, _) => await StartAsync();
    }

    private ToolStripButton AddButton(string text, string description, Action action)
    {
        var button = new ToolStripButton(text)
        {
            ToolTipText = description,
            AccessibleName = description,
            Padding = new Padding(8, 4, 8, 4)
        };
        button.Click += (_, _) => action();
        navigation.Items.Add(button);
        return button;
    }

    private async Task StartAsync()
    {
        try
        {
            var directory = ExtensionBundle.DataDirectory;
            var (extensionDirectory, changed) = ExtensionBundle.Extract(directory);
            var options = new CoreWebView2EnvironmentOptions { AreBrowserExtensionsEnabled = true };
            environment = await CoreWebView2Environment.CreateAsync(userDataFolder: Path.Combine(directory, "Profile"), options: options);
            await page.EnsureCoreWebView2Async(environment);

            var extensions = await page.CoreWebView2.Profile.GetBrowserExtensionsAsync();
            var extension = changed ? null : extensions.FirstOrDefault(item => item.Name == "speedМЭШ");
            extension ??= await page.CoreWebView2.Profile.AddBrowserExtensionAsync(extensionDirectory);
            await workspace.InitializeAsync(environment, extension.Id);
            MaterialLibrary.Observe(page.CoreWebView2, access => _ = UpdateLibraryAccessAsync(access));
            page.CoreWebView2.NewWindowRequested += OpenWebWindow;
            page.CoreWebView2.HistoryChanged += (_, _) => UpdateHistory();
            page.CoreWebView2.NavigationStarting += (_, _) =>
            {
                libraryDenied = false;
                openInBrowser.Visible = false;
                status.Text = "Загрузка МЭШ…";
            };
            page.CoreWebView2.NavigationCompleted += (_, args) =>
            {
                status.Text = args.IsSuccess || args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled
                    ? ""
                    : $"Страница не загрузилась ({args.WebErrorStatus}). Нажмите «Обновить», чтобы повторить.";
                UpdateHistory();
            };
            navigation.Enabled = true;
            GoTo("account/desktop");
            _ = CheckUpdatesAsync(false);
        }
        catch (Exception error)
        {
            status.Text = "Не удалось запустить speedМЭШ.";
            MessageBox.Show(this, $"Проверьте, установлен ли Microsoft Edge WebView2 Runtime.\n\n{error.Message}",
                Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private async Task CheckUpdatesAsync(bool interactive)
    {
        if (checkingUpdate || IsDisposed) return;
        checkingUpdate = true;
        updates.Enabled = false;
        using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(5));
        try
        {
            var version = typeof(MeshWindow).Assembly.GetName().Version ?? new Version(0, 0);
            pendingRelease ??= await ReleaseUpdates.CheckAsync(version, timeout.Token);
            if (IsDisposed) return;
            if (pendingRelease is null)
            {
                if (interactive) MessageBox.Show(this, $"Установлена актуальная версия {version.ToString(3)}.", Text);
                return;
            }

            updates.Text = $"Обновить до {pendingRelease.Version.ToString(3)}";
            if (!interactive || MessageBox.Show(this, $"Загрузить и запустить установщик speedМЭШ {pendingRelease.Version.ToString(3)} из GitHub Releases?",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;

            updates.Text = "Загрузка обновления…";
            var installer = await ReleaseUpdates.DownloadInstallerAsync(pendingRelease, timeout.Token);
            if (IsDisposed) return;
            Process.Start(new ProcessStartInfo(installer) { UseShellExecute = true });
            updates.Text = $"Обновить до {pendingRelease.Version.ToString(3)}";
        }
        catch (Exception error) when (error is HttpRequestException or OperationCanceledException or IOException or
            InvalidDataException or UnauthorizedAccessException or JsonException or KeyNotFoundException or System.ComponentModel.Win32Exception)
        {
            if (IsDisposed) return;
            updates.Text = "Обновления";
            if (interactive) MessageBox.Show(this, $"Не удалось установить или проверить обновление.\n\n{error.Message}", Text,
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        finally
        {
            checkingUpdate = false;
            if (!IsDisposed) updates.Enabled = true;
        }
    }

    private async Task CreateDraftAsync(KtpDraft draft)
    {
        if (creatingDraft)
        {
            workspace.ReportDraftError("В приложении уже создаётся КТП.");
            return;
        }
        creatingDraft = true;
        var browser = page.CoreWebView2;
        var loaded = new TaskCompletionSource<bool>();
        void Completed(object? _, CoreWebView2NavigationCompletedEventArgs args) => loaded.TrySetResult(args.IsSuccess);
        browser.NavigationCompleted += Completed;
        try
        {
            workspace.Hide();
            browser.Navigate(NewPlanUrl);
            if (!await loaded.Task.WaitAsync(TimeSpan.FromSeconds(35)) || !string.Equals(browser.Source, NewPlanUrl, StringComparison.Ordinal))
                throw new InvalidOperationException("Откройте сессию преподавателя МЭШ и повторите импорт.");
            var id = Guid.NewGuid().ToString("N");
            await browser.ExecuteScriptAsync(DraftScript(draft, id));
            var deadline = DateTime.UtcNow.AddMinutes(45);
            while (!IsDisposed && DateTime.UtcNow < deadline)
            {
                if (!string.Equals(browser.Source, NewPlanUrl, StringComparison.Ordinal))
                    throw new InvalidOperationException("Редактор КТП закрыт. Проверьте список черновиков перед повторным импортом.");
                var json = await browser.ExecuteScriptAsync($"window.__speedmeshKtp?.runId === '{id}' ? window.__speedmeshKtp : null");
                var result = JsonSerializer.Deserialize<DraftProgress>(json, BrowserJson)
                    ?? throw new InvalidOperationException("Импорт прерван. Проверьте состояние черновика в МЭШ.");
                status.Text = result.Message;
                if (result.Done)
                {
                    var details = result.Unresolved.Length == 0 ? "" : "\n\nПодберите дидактические единицы в МЭШ для следующих строк:\n" +
                        string.Join('\n', result.Unresolved.Take(12)) + (result.Unresolved.Length > 12 ? $"\nЕщё строк: {result.Unresolved.Length - 12}." : "");
                    if (!result.Success) workspace.ReportDraftError(result.Message);
                    MessageBox.Show(this, result.Message + details, "Импорт КТП", MessageBoxButtons.OK,
                        result.Success ? MessageBoxIcon.Information : MessageBoxIcon.Warning);
                    return;
                }
                await Task.Delay(350);
            }
            if (!IsDisposed) throw new TimeoutException("Истекло время ожидания импорта. Проверьте редактор КТП.");
        }
        catch (Exception error) when (error is InvalidOperationException or TimeoutException or IOException or JsonException or
            System.Runtime.InteropServices.COMException)
        {
            if (IsDisposed) return;
            status.Text = error.Message;
            workspace.ReportDraftError(error.Message);
            MessageBox.Show(this, error.Message, "Импорт КТП", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
        finally
        {
            browser.NavigationCompleted -= Completed;
            creatingDraft = false;
        }
    }

    internal static string DraftScript(KtpDraft draft, string id)
    {
        using var stream = typeof(MeshWindow).Assembly.GetManifestResourceStream("ktp-draft.js")
            ?? throw new InvalidOperationException("Сценарий создания КТП отсутствует в сборке.");
        using var reader = new StreamReader(stream);
        return $"void ({reader.ReadToEnd()})({JsonSerializer.Serialize(draft, BrowserJson)},{JsonSerializer.Serialize(id)});";
    }

    private sealed record DraftProgress(bool Done, bool Success, string Message, string[] Unresolved);

    private void GoTo(string path)
    {
        workspace.Hide();
        page.CoreWebView2.Navigate(Teacher + path);
    }

    private void UpdateHistory()
    {
        back.Enabled = page.CanGoBack;
        forward.Enabled = page.CanGoForward;
    }

    private async Task UpdateLibraryAccessAsync(bool authorized)
    {
        if (libraryDenied == !authorized || IsDisposed) return;
        libraryDenied = !authorized;
        openInBrowser.Visible = !authorized;
        status.Text = authorized ? "" : "Библиотека отклонила вход (401).";
        var eventName = authorized ? "speedmesh-library-ready" : "speedmesh-library-auth-required";
        try { await page.ExecuteScriptAsync($"document.dispatchEvent(new Event('{eventName}')); "); }
        catch (Exception error) when (error is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }

    private void OpenCurrentInBrowser()
    {
        try { MaterialLibrary.OpenInBrowser(page.CoreWebView2.Source); }
        catch (System.ComponentModel.Win32Exception) { status.Text = "Не удалось открыть браузер Windows."; }
    }

    private void OpenInEdge()
    {
        try { EdgeMode.Open(page.CoreWebView2?.Source ?? ""); }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            status.Text = $"Не удалось открыть speedМЭШ в Edge. {error.Message}";
        }
    }

    private async Task OpenLibraryAsync()
    {
        try
        {
            workspace.Hide();
            var browser = await CreateWebWindowAsync("Библиотека МЭШ");
            browser.Navigate(MaterialLibrary.LibraryUrl);
        }
        catch (Exception error) when (error is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            status.Text = "Не удалось открыть Библиотеку МЭШ.";
        }
    }

    private void OpenPanel(string tab)
    {
        try
        {
            workspace.Open(tab);
        }
        catch (Exception error) when (error is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            status.Text = "Не удалось открыть панель speedМЭШ. Обновите страницу.";
        }
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.Escape && workspace.Visible && workspace.ContainsFocus)
        {
            workspace.Hide();
            page.Focus();
            return true;
        }
        if (keyData == Keys.F5 && page.CoreWebView2 is not null)
        {
            page.Reload();
            return true;
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    private async void OpenWebWindow(object? sender, CoreWebView2NewWindowRequestedEventArgs args)
    {
        if (environment is null) return;
        var deferral = args.GetDeferral();
        try
        {
            args.NewWindow = await CreateWebWindowAsync("МЭШ");
        }
        catch (Exception)
        {
            args.Handled = true;
            status.Text = "Не удалось открыть новое окно МЭШ.";
        }
        finally
        {
            deferral.Complete();
        }
    }

    private async Task<CoreWebView2> CreateWebWindowAsync(string title)
    {
        var window = new Form { Text = title, Icon = Icon, Width = 1100, Height = 780, StartPosition = FormStartPosition.CenterParent };
        var browser = new WebView2 { Dock = DockStyle.Fill };
        window.Controls.Add(browser);
        window.Show(this);
        try
        {
            await browser.EnsureCoreWebView2Async(environment);
            var core = browser.CoreWebView2;
            core.NewWindowRequested += OpenWebWindow;
            core.DocumentTitleChanged += (_, _) => window.Text = core.DocumentTitle;
            core.WindowCloseRequested += (_, _) => window.Close();
            return core;
        }
        catch
        {
            if (!window.IsDisposed) window.Close();
            throw;
        }
    }
}

internal sealed class WorkspaceDock : Panel
{
    private readonly WebView2 browser = new() { Dock = DockStyle.Fill };
    private readonly ToolStripLabel title = new();
    private string? extensionId;

    internal WorkspaceDock()
    {
        Dock = DockStyle.Right;
        Width = 370;
        Visible = false;
        var header = new ToolStrip { GripStyle = ToolStripGripStyle.Hidden };
        var close = new ToolStripButton("Закрыть") { Alignment = ToolStripItemAlignment.Right };
        close.Click += (_, _) => Hide();
        header.Items.AddRange([title, close]);
        Controls.Add(browser);
        Controls.Add(header);
    }

    internal event Action<string>? RouteRequested;
    internal event Action<KtpDraft>? DraftRequested;
    internal WebView2 Browser => browser;

    internal async Task InitializeAsync(CoreWebView2Environment environment, string installedExtensionId)
    {
        extensionId = installedExtensionId;
        await browser.EnsureCoreWebView2Async(environment);
        var export = new ExportWorkspace(installedExtensionId);
        export.Connect(browser.CoreWebView2);
        export.DraftRequested += draft => DraftRequested?.Invoke(draft);
        browser.CoreWebView2.WebMessageReceived += (_, message) =>
        {
            if (!export.IsWorkspace(message.Source) || message.WebMessageAsJson.Length > 512) return;
            using var document = JsonDocument.Parse(message.WebMessageAsJson);
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("type", out var type) ||
                type.ValueKind != JsonValueKind.String) return;
            if (type.GetString() == "speedmesh-close-workspace") Hide();
            if (type.GetString() != "speedmesh-open-route" || !root.TryGetProperty("route", out var route) ||
                route.ValueKind != JsonValueKind.String) return;
            var path = route.GetString() switch
            {
                "schedule" => "account/schedule",
                "journal" => "study-process/journal/my",
                "planning" => "study-process/planning",
                _ => null,
            };
            if (path is null) return;
            Hide();
            RouteRequested?.Invoke(path);
        };
    }

    internal void ReportDraftError(string message)
    {
        if (extensionId is null || !new ExportWorkspace(extensionId).IsWorkspace(browser.CoreWebView2.Source)) return;
        browser.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(new { type = "speedmesh-draft-error", error = message }));
    }

    internal void Open(string tab)
    {
        if (extensionId is null || browser.CoreWebView2 is null) return;
        var (heading, path) = tab switch
        {
            "settings" => ("Настройки speedМЭШ", "popup.html?desktop=1"),
            "word-native" => ("Рабочая программа Word", "mesh-export.html?mode=word-native"),
            "ktp-pdf" => ("Импорт КТП из PDF", "mesh-export.html?mode=ktp-pdf"),
            _ => ("Сценарии speedМЭШ", "mesh-export.html"),
        };
        title.Text = heading;
        Show();
        browser.CoreWebView2.Navigate($"chrome-extension://{extensionId}/{path}");
    }
}

internal static class ExtensionBundle
{
    internal static string DataDirectory =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "SpeedMesh");

    internal static (string Directory, bool Changed) Extract(string directory)
    {
        const string prefix = "extension/";
        var destination = Path.Combine(directory, "Extension");
        var assembly = Assembly.GetExecutingAssembly();
        var changed = false;
        foreach (var name in assembly.GetManifestResourceNames().Where(name => name.StartsWith(prefix, StringComparison.Ordinal)))
        {
            var path = Path.Combine(destination, name[prefix.Length..]);
            using var source = assembly.GetManifestResourceStream(name)!;
            using var buffer = new MemoryStream();
            source.CopyTo(buffer);
            var contents = buffer.ToArray();
            if (File.Exists(path) && File.ReadAllBytes(path).AsSpan().SequenceEqual(contents)) continue;

            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            var temporaryPath = $"{path}.{Guid.NewGuid():N}.tmp";
            try
            {
                File.WriteAllBytes(temporaryPath, contents);
                File.Move(temporaryPath, path, overwrite: true);
                changed = true;
            }
            finally
            {
                File.Delete(temporaryPath);
            }
        }
        return (destination, changed);
    }
}
