using System.Globalization;
using System.IO.Compression;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace SpeedMesh;

internal sealed record PlanLesson(string Topic, string Lesson, string Type, int? Hours);

internal static partial class WordPlan
{
    const int DocumentLimit = 12 * 1024 * 1024;

    internal static List<PlanLesson> Read(string path)
    {
        using var archive = ZipFile.OpenRead(path);
        var document = archive.GetEntry("word/document.xml")
            ?? throw new InvalidDataException("В документе Word отсутствует текст рабочей программы.");
        if (document.Length > DocumentLimit) throw new InvalidDataException("Документ Word слишком большой.");

        using var stream = document.Open();
        using var reader = XmlReader.Create(stream, new XmlReaderSettings
        {
            DtdProcessing = DtdProcessing.Prohibit,
            MaxCharactersInDocument = DocumentLimit,
        });
        var root = XDocument.Load(reader).Root
            ?? throw new InvalidDataException("Документ Word пуст.");
        var ns = root.Name.Namespace;
        var candidates = root.Descendants(ns + "tbl").Select(table => ReadTable(table, ns));
        var plan = candidates.MaxBy(rows => rows.Count);
        if (plan is null || plan.Count == 0)
            throw new InvalidDataException("Не найдена таблица с темами и занятиями. Нужны колонки «Тема», «Содержание» и «Часы».");
        return plan;
    }

    private static List<PlanLesson> ReadTable(XElement table, XNamespace ns)
    {
        var lessons = new List<PlanLesson>();
        string? topic = null;
        var type = "Теория";
        foreach (var row in table.Elements(ns + "tr"))
        {
            var cells = row.Elements(ns + "tc").Select(cell => ReadCell(cell, ns)).ToArray();
            if (cells.Length == 0) continue;
            var title = cells[0];
            var match = TopicTitle().Match(title);
            if (match.Success)
            {
                topic = match.Groups[1].Value.Trim();
                if (topic.Length == 0) topic = title;
                type = "Теория";
                continue;
            }
            if (topic is null || cells.Length < 3) continue;

            var lesson = cells[2];
            if (lesson.Length == 0 || TableHeader().IsMatch(lesson)) continue;
            var hours = cells.Length > 3 &&
                int.TryParse(cells[3], NumberStyles.None, CultureInfo.InvariantCulture, out var number) &&
                number is > 0 and <= 200 ? number : (int?)null;
            if (SectionTitle().IsMatch(lesson) && hours is null)
            {
                type = lesson.StartsWith("Практическ", StringComparison.OrdinalIgnoreCase) ? "Практика"
                    : lesson.StartsWith("Лабораторн", StringComparison.OrdinalIgnoreCase) ? "Лабораторная"
                    : lesson.StartsWith("Самостоятельн", StringComparison.OrdinalIgnoreCase) ? "Самостоятельная"
                    : "Теория";
                continue;
            }
            lessons.Add(new PlanLesson(topic, lesson, type, hours));
        }
        return lessons;
    }

    private static string ReadCell(XElement cell, XNamespace ns)
    {
        var paragraphs = cell.Elements(ns + "p").Select(paragraph =>
            string.Concat(paragraph.Descendants(ns + "t").Select(text => text.Value)));
        return Whitespace().Replace(string.Join(' ', paragraphs), " ").Trim();
    }

    internal static void SaveCsv(string path, IReadOnlyList<PlanLesson> lessons)
    {
        using var output = new StreamWriter(path, false, new UTF8Encoding(encoderShouldEmitUTF8Identifier: true));
        output.WriteLine("Тема;Занятие;Тип;Часы");
        foreach (var item in lessons)
            output.WriteLine(string.Join(';', Quote(item.Topic), Quote(item.Lesson), Quote(item.Type), item.Hours?.ToString(CultureInfo.InvariantCulture)));
    }

    private static string Quote(string value)
    {
        if (value.Length > 0 && "=+-@".Contains(value[0])) value = "'" + value;
        return "\"" + value.Replace("\"", "\"\"") + "\"";
    }

    [GeneratedRegex(@"^Тема(?=\s|[.:–-]|$)(?:\s+[\d.]+)?[\s.:–-]*(.*)$", RegexOptions.IgnoreCase)]
    private static partial Regex TopicTitle();

    [GeneratedRegex(@"^(?:Итого|Всего|Содержание)\s*[:.]?$", RegexOptions.IgnoreCase)]
    private static partial Regex TableHeader();

    [GeneratedRegex(@"^(?:Практические занятия|Лабораторные работы|Самостоятельная работа|Содержание учебного материала)\s*[:.]?$", RegexOptions.IgnoreCase)]
    private static partial Regex SectionTitle();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Whitespace();
}
