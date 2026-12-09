using System.ComponentModel;
using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;

namespace SpeedMesh;

internal sealed class ExportWorkspace(string extensionId, string? sourceDirectory = null)
{
    private const int FileLimit = 16 * 1024 * 1024;
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private readonly string source = sourceDirectory ??
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "mesh_export");
    private bool running;
    private KtpPreview? pdfPreview;
    internal event Action<KtpDraft>? DraftRequested;

    internal void Connect(CoreWebView2 browser)
    {
        browser.WebMessageReceived += async (_, message) =>
        {
            if (!IsWorkspace(message.Source)) return;
            await ReceiveAsync(browser, message.WebMessageAsJson);
        };
    }

    internal bool IsWorkspace(string address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri) && uri.Scheme == "chrome-extension" &&
        uri.Host == extensionId && uri.AbsolutePath == "/mesh-export.html";

    private async Task ReceiveAsync(CoreWebView2 browser, string json)
    {
        if (json.Length > 2 * (((FileLimit + 2) / 3) * 4) + 1024) return;
        ExportRequest? request;
        try { request = JsonSerializer.Deserialize<ExportRequest>(json, Json); }
        catch (JsonException) { return; }
        if (request?.Type == "speedmesh-draft" && json.Length < 32768)
        {
            try
            {
                var selection = JsonSerializer.Deserialize<DraftSelection>(json, Json);
                var draft = BuildDraft(selection);
                DraftRequested?.Invoke(draft);
            }
            catch (Exception error) when (error is ArgumentException or JsonException)
            {
                Reply(browser, new { type = "speedmesh-draft-error", error = error.Message });
            }
            return;
        }
        if (request is null || request.Type != "speedmesh-export" || !Guid.TryParse(request.Id, out _)) return;
        if (running)
        {
            Reply(browser, new { request.Id, error = "Дождитесь завершения текущего разбора." });
            return;
        }

        running = true;
        try
        {
            pdfPreview = null;
            var result = await RunAsync(request.Mode, request.Files ?? [], request.SecondName);
            Reply(browser, new { request.Id, result });
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException or
            InvalidOperationException or InvalidDataException or JsonException or Win32Exception or TimeoutException)
        {
            Reply(browser, new { request.Id, error = error.Message });
        }
        finally { running = false; }
    }

    private void Reply(CoreWebView2 browser, object data)
    {
        try
        {
            if (IsWorkspace(browser.Source)) browser.PostWebMessageAsJson(JsonSerializer.Serialize(data, Json));
        }
        catch (COMException) { }
        catch (InvalidOperationException) { }
    }

    internal async Task<JsonElement> RunAsync(string? mode, string?[] data, string? secondName = null)
    {
        string[] suffixes = mode switch
        {
            "word" or "word-native" => [".docx"],
            "ktp-pdf" => [".pdf", ".pdf"],
            "pair" or "five-pairs" => [".ods"],
            "attendance" or "performance" => [".csv", ".csv"],
            _ => throw new ArgumentException("Выберите сценарий из списка."),
        };
        if (data.Length != suffixes.Length) throw new ArgumentException("Выберите файлы для этого сценария.");
        if (mode is not ("word-native" or "ktp-pdf") && !Directory.Exists(source))
            throw new DirectoryNotFoundException($"Папка mesh_export недоступна: {source}");

        var workspace = Directory.CreateTempSubdirectory("speedmesh-export-");
        var inputs = new List<string>();
        var runner = Path.Combine(workspace.FullName, "adapter.py");
        try
        {
            for (var index = 0; index < data.Length; index++)
            {
                var encoded = data[index];
                if (string.IsNullOrEmpty(encoded) || encoded.Length > ((FileLimit + 2) / 3) * 4)
                    throw new ArgumentException("Каждый входной файл должен быть не больше 16 МБ.");
                byte[] bytes;
                try { bytes = Convert.FromBase64String(encoded); }
                catch (FormatException) { throw new ArgumentException("Не удалось прочитать входной файл."); }
                if (bytes.Length > FileLimit) throw new ArgumentException("Каждый входной файл должен быть не больше 16 МБ.");
                var input = Path.Combine(workspace.FullName, index + suffixes[index]);
                inputs.Add(input);
                await File.WriteAllBytesAsync(input, bytes);
            }
            if (mode == "word-native") return await PreviewNativeWord(inputs[0], workspace.FullName);
            if (mode == "ktp-pdf")
            {
                pdfPreview = await Task.Run(() => PdfPlan.Read(inputs[0], inputs[1], secondName ?? ""));
                return JsonSerializer.SerializeToElement(pdfPreview, Json);
            }

            await using (var original = Assembly.GetExecutingAssembly().GetManifestResourceStream("mesh-export-adapter.py")
                ?? throw new InvalidOperationException("Адаптер mesh_export отсутствует в сборке."))
            await using (var destination = File.Create(runner))
                await original.CopyToAsync(destination);

            var python = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "py.exe");
            if (!File.Exists(python)) throw new FileNotFoundException("Для исходных функций mesh_export требуется Python 3 с Python Launcher.");
            var start = new ProcessStartInfo(python)
            {
                WorkingDirectory = workspace.FullName,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            foreach (var arg in new[] { "-3", "-I", runner, mode!, source }.Concat(inputs)) start.ArgumentList.Add(arg);
            using var process = Process.Start(start) ?? throw new InvalidOperationException("Не удалось запустить Python.");
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            try { await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(25)); }
            catch (TimeoutException)
            {
                process.Kill(entireProcessTree: true);
                await process.WaitForExitAsync();
                throw new TimeoutException("Разбор файла занял слишком много времени.");
            }
            if (process.ExitCode != 0)
            {
                await errors;
                throw new InvalidOperationException("Сценарий mesh_export завершился ошибкой. Проверьте входные файлы и версию Python.");
            }
            return JsonSerializer.Deserialize<JsonElement>(await output, Json);
        }
        finally
        {
            foreach (var input in inputs) File.Delete(input);
            File.Delete(runner);
            var nativeCsv = Path.Combine(workspace.FullName, "preview.csv");
            File.Delete(nativeCsv);
            workspace.Delete();
        }
    }

    private static async Task<JsonElement> PreviewNativeWord(string input, string directory)
    {
        var lessons = await Task.Run(() => WordPlan.Read(input));
        var csv = Path.Combine(directory, "preview.csv");
        WordPlan.SaveCsv(csv, lessons);
        return JsonSerializer.SerializeToElement(new
        {
            columns = new[] { "Тема", "Занятие", "Тип", "Часы" },
            rows = lessons.Select(item => new object?[] { item.Topic, item.Lesson, item.Type, item.Hours }),
            summary = $"Занятий: {lessons.Count}. Академических часов: {lessons.Sum(item => item.Hours ?? 0)}.",
            fileName = "КТП из рабочей программы.csv",
            artifact = await File.ReadAllTextAsync(csv, Encoding.UTF8),
        }, Json);
    }

    private KtpDraft BuildDraft(DraftSelection? selection)
    {
        if (selection is null || pdfPreview?.Subjects.ElementAtOrDefault(selection.Index) is not { } subject)
            throw new ArgumentException("Сначала разберите PDF и выберите дисциплину.");
        var name = selection.Name?.Trim() ?? "";
        var specialty = selection.Specialty?.Trim() ?? "";
        var qualification = selection.Qualification?.Trim() ?? "";
        var discipline = selection.Discipline?.Trim() ?? "";
        var year = selection.Year ?? "";
        if (name.Length is < 1 or > 220 || specialty.Length is < 1 or > 160 || qualification.Length is < 1 or > 160 ||
            discipline.Length is < 1 or > 180 || year.Length != 4 || !int.TryParse(year, out var number) ||
            number is < 2020 or > 2049 || selection.Basis is not ("9" or "11"))
            throw new ArgumentException("Проверьте название, дисциплину, специальность, квалификацию, год и базу обучения.");
        var lessons = subject.Lessons.Where(lesson => lesson.Course == selection.Course).ToArray();
        foreach (var edit in selection.Edits ?? [])
        {
            if (edit.Index < 0 || edit.Index >= lessons.Length || edit.Hours is < 0 or > 350 ||
                edit.Kind is not ("" or "ТЗ" or "ПЗ" or "ЛЗ" or "С" or "СР" or "К" or "ПА"))
                throw new ArgumentException("Проверьте виды и часы занятий в таблице.");
            lessons[edit.Index] = lessons[edit.Index] with { Hours = edit.Hours, Kind = edit.Kind };
        }
        lessons = lessons.Where(lesson => lesson.Hours > 0).ToArray();
        if (lessons.Length == 0 || lessons.Sum(lesson => lesson.Hours) > 350 || lessons.Any(lesson => lesson.Kind.Length == 0))
            throw new ArgumentException("Для создания черновика нужен курс с указанными видами занятий и объёмом до 350 часов.");
        return new KtpDraft(name, subject.Code, discipline, specialty, qualification, year, selection.Basis, selection.Course, lessons);
    }

    private sealed record ExportRequest(string? Type, string? Id, string? Mode, string?[]? Files, string? SecondName);
    private sealed record DraftSelection(int Index, int Course, string? Name, string? Discipline, string? Specialty,
        string? Qualification, string? Year, string? Basis, LessonEdit[]? Edits);
    private sealed record LessonEdit(int Index, int Hours, string Kind);
}
