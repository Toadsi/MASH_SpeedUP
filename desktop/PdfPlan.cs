using System.Text.RegularExpressions;
using UglyToad.PdfPig;
using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.DocumentLayoutAnalysis.WordExtractor;

namespace SpeedMesh;

internal sealed record KtpLesson(string Topic, string Title, string Kind, int Hours, int Course, int Semester);
internal sealed record KtpSubject(string Code, string Name, List<KtpLesson> Lessons)
{
    public List<string> Warnings { get; } = [];
    public int DeclaredHours { get; set; }
}
internal sealed record KtpMetadata(string Specialty, string Qualification, string Year, string Basis);
internal sealed record KtpPreview(KtpMetadata Metadata, List<KtpSubject> Subjects);
internal sealed record KtpDraft(string Name, string Code, string Subject, string Specialty, string Qualification,
    string Year, string Basis, int Course, KtpLesson[] Lessons);

internal static partial class PdfPlan
{
    internal static KtpPreview Read(string program, string curriculum, string curriculumName)
    {
        try
        {
            var subjects = ReadProgram(program);
            if (subjects.Count == 0)
                throw new InvalidDataException("В рабочей программе PDF не найдены таблицы с темами, видами занятий и часами.");
            return new KtpPreview(ReadCurriculum(curriculum, curriculumName), subjects);
        }
        catch (Exception error) when (error is not OutOfMemoryException and not InvalidDataException)
        {
            throw new InvalidDataException("Не удалось прочитать PDF. Проверьте, что оба файла открываются и содержат текст.", error);
        }
    }

    private static List<KtpSubject> ReadProgram(string path)
    {
        using var pdf = PdfDocument.Open(path);
        if (pdf.NumberOfPages > 500) throw new InvalidDataException("Поддерживаются рабочие программы до 500 страниц.");

        var subjects = new List<KtpSubject>();
        KtpSubject? subject = null;
        var topic = "";
        var kind = "";
        var course = 1;
        var semester = 1;
        double[]? lastColumns = null;
        var previousPage = 0;
        foreach (var page in pdf.GetPages())
        {
            var borders = page.Paths.Select(path => path.GetBoundingRectangle()).OfType<PdfRectangle>().ToArray();
            var columns = borders.Where(rect => rect.Width < 2 && rect.Height > 7)
                .GroupBy(rect => Math.Round(rect.Left))
                .OrderByDescending(group => group.Sum(rect => rect.Height)).Take(7)
                .Select(group => group.Average(rect => rect.Left)).Order().ToArray();
            if (columns.Length != 7 && subject is not null && page.Number == previousPage + 1 && lastColumns is not null)
                columns = lastColumns;
            if (columns.Length != 7 || columns[3] - columns[2] < 120) continue;
            var words = Words(page);
            var horizontal = borders.Where(rect => rect.Height < 2 && rect.Width > 20).ToArray();
            var edge = Math.Round(borders.Where(rect => rect.Width < 2 && rect.Height > 7 &&
                Math.Abs(rect.Left - columns[0]) < 1).Min(rect => rect.Bottom));
            var rows = Rules(horizontal, columns[2], columns[3], edge);
            if (rows.Length < 2) continue;

            var heading = ContentTitle().Match(Cell(words, 0, page.Width, rows[0], page.Height));
            if (heading.Success)
            {
                subject = new KtpSubject(heading.Groups[1].Value.Replace(" ", ""), heading.Groups[2].Value, []);
                subjects.Add(subject);
                topic = kind = "";
                course = semester = 1;
            }
            if (subject is null) continue;
            lastColumns = columns;
            previousPage = page.Number;

            var topics = Rules(horizontal, columns[0], columns[1], edge);
            var kinds = Rules(horizontal, columns[1], columns[2], edge);
            var topicsAt = Groups(words, topics, columns[0], columns[1]);
            var kindsAt = Groups(words, kinds, columns[1], columns[2]);
            for (var row = 0; row + 1 < rows.Length; row++)
            {
                var top = rows[row];
                var bottom = rows[row + 1];
                // Word tables use merged cells for themes, formats, and semester markers.
                if (topicsAt.TryGetValue(top, out var topicCell) && TopicTitle().Match(topicCell) is { Success: true } topicMatch)
                {
                    topic = topicMatch.Groups[1].Value.Trim();
                    kind = "";
                }
                if (kindsAt.TryGetValue(top, out var kindCell) && Kind(kindCell) is { } newKind) kind = newKind;
                else if (Kind(Cell(words, columns[1], columns[2], bottom, top)) is { } rowKind) kind = rowKind;
                var label = Cell(words, columns[0], columns[3], bottom, top);
                if (SemesterTitle().Match(label) is { Success: true } semesterMatch)
                {
                    course = int.Parse(semesterMatch.Groups[1].Value);
                    semester = int.Parse(semesterMatch.Groups[2].Value);
                    continue;
                }
                var hoursText = Cell(words, columns[3], columns[4], bottom, top);
                var numeric = int.TryParse(hoursText, out var hours) && hours is > 0 and <= 500;
                if (TotalTitle().IsMatch(label))
                {
                    if (int.TryParse(hoursText.Split('/')[0].Trim(), out var declared)) subject.DeclaredHours = declared;
                    subject = null;
                    break;
                }
                if (topic.Length == 0 || label.StartsWith("Раздел ", StringComparison.OrdinalIgnoreCase)) continue;
                var attestation = AttestationTitle().IsMatch(label);
                var practice = label.StartsWith("Практической подготовка", StringComparison.OrdinalIgnoreCase) ||
                    label.StartsWith("Практическая подготовка", StringComparison.OrdinalIgnoreCase);
                var title = attestation ? label : Cell(words, columns[2], columns[3], bottom, top);
                if (title.Length == 0) continue;
                if (numeric)
                {
                    var lessonKind = attestation ? "ПА" : practice ? "ПЗ" : kind;
                    if (lessonKind.Length == 0)
                        subject.Warnings.Add($"Стр. {page.Number}. Вид занятия не определён — {title}");
                    subject.Lessons.Add(new KtpLesson(topic, title, lessonKind, hours, course, semester));
                }
                else if (row == 0 && hoursText.Length == 0 && subject.Lessons.Count > 0)
                {
                    var previous = subject.Lessons[^1];
                    subject.Lessons[^1] = previous with { Title = previous.Title + " " + title };
                }
                else if (hoursText.Length == 0)
                {
                    subject.Warnings.Add($"Стр. {page.Number}. Часы не указаны — {title}");
                    subject.Lessons.Add(new KtpLesson(topic, title, kind, 0, course, semester));
                }
            }
        }

        foreach (var item in subjects)
        {
            if (item.DeclaredHours > 0 && item.Lessons.Sum(lesson => lesson.Hours) != item.DeclaredHours)
                item.Warnings.Add($"В таблице указано {item.DeclaredHours} ч., распознано {item.Lessons.Sum(lesson => lesson.Hours)} ч.");
        }
        return subjects.Where(item => item.Lessons.Count > 0).ToList();
    }

    private static KtpMetadata ReadCurriculum(string path, string name)
    {
        using var pdf = PdfDocument.Open(path);
        var cover = string.Join(' ', pdf.GetPages().Take(15).Select(page => Cell(Words(page), 0, page.Width, 0, page.Height)));
        if (string.IsNullOrWhiteSpace(cover)) throw new InvalidDataException("В PDF образовательной программы не найден текст.");
        var specialty = SpecialtyTitle().Match(cover).Groups[1].Value;
        var qualification = QualificationTitle().Match(cover).Groups[1].Value;
        var year = YearNumber().Match(Path.GetFileNameWithoutExtension(name)).Value;
        if (year.Length == 0) year = YearNumber().Match(cover).Value;
        var basis = cover.Contains("основного общего образования", StringComparison.OrdinalIgnoreCase) ? "9"
            : cover.Contains("среднего общего образования", StringComparison.OrdinalIgnoreCase) ? "11" : "";
        return new KtpMetadata(specialty, qualification, year, basis);
    }

    private static Word[] Words(Page page) => page.GetWords(NearestNeighbourWordExtractor.Instance)
        .Where(word => !string.IsNullOrWhiteSpace(word.Text)).ToArray();

    private static double[] Rules(IEnumerable<PdfRectangle> borders, double left, double right, double edge) => borders
        .Where(rect => rect.Left <= left + 1.5 && rect.Right >= right - 1.5 && rect.Right > left)
        .Select(rect => Math.Round(rect.Bottom)).Append(edge).Distinct().OrderDescending().ToArray();

    private static Dictionary<double, string> Groups(Word[] words, double[] borders, double left, double right)
    {
        var cells = new Dictionary<double, string>();
        for (var index = 0; index + 1 < borders.Length; index++)
            cells[borders[index]] = Cell(words, left, right, borders[index + 1], borders[index]);
        return cells;
    }

    private static string Cell(Word[] words, double left, double right, double bottom, double top)
    {
        var inside = words.Where(word =>
        {
            var box = word.BoundingBox;
            var y = (box.Bottom + box.Top) / 2;
            var x = (box.Left + box.Right) / 2;
            return x >= left && x < right && y >= bottom && y < top;
        }).OrderByDescending(word => word.BoundingBox.Bottom);
        // Superscripts and Cyrillic descenders have slightly different vertical bounds.
        var lines = new List<List<Word>>();
        foreach (var word in inside)
        {
            if (lines.Count == 0 || lines[^1][0].BoundingBox.Bottom - word.BoundingBox.Bottom > 4) lines.Add([]);
            lines[^1].Add(word);
        }
        var value = string.Join(' ', lines.SelectMany(line => line.OrderBy(word => word.BoundingBox.Left)).Select(word => word.Text));
        return Regex.Replace(Regex.Replace(value, @"\s+", " "), @"\s+([,.;:?!])", "$1").Trim();
    }

    private static string? Kind(string value) => value.Replace(" ", "").ToUpperInvariant() switch
    {
        "ТЗ" => "ТЗ", "ПЗ" => "ПЗ", "ЛЗ" or "ЛР" => "ЛЗ", "С" or "СЗ" => "С", "СР" => "СР",
        "К" or "КПА" or "К(ПА)" => "К", _ => null
    };

    [GeneratedRegex(@"СОДЕРЖАНИЕ (?:ДОПОЛНИТЕЛЬНОГО УЧЕБНОГО ПРЕДМЕТА|УЧЕБНОЙ ДИСЦИПЛИНЫ|УЧЕБНОГО ПРЕДМЕТА)\s+([А-ЯЁA-Z]{2,6}\s*\.\s*\d{2})\s+(.+)", RegexOptions.IgnoreCase)]
    private static partial Regex ContentTitle();
    [GeneratedRegex(@"^Тема\s*[\d.]+[ .:–-]*(.+)$", RegexOptions.IgnoreCase)]
    private static partial Regex TopicTitle();
    [GeneratedRegex(@"^Курс\s+(\d)\s+Семест\s*р\s+(\d+)$", RegexOptions.IgnoreCase)]
    private static partial Regex SemesterTitle();
    [GeneratedRegex(@"^(?:Об[ъь][её]м\s+(?:дисциплины|(?:дополнительного )?учебного предмета)|Всего по дисциплине)\s*[:.]?$", RegexOptions.IgnoreCase)]
    private static partial Regex TotalTitle();
    [GeneratedRegex(@"^Промежуточная аттестация\b", RegexOptions.IgnoreCase)]
    private static partial Regex AttestationTitle();
    [GeneratedRegex(@"\b\d{2}\.\d{2}\.\d{2}\s+(Компьютерные системы и комплексы|[А-ЯЁ][а-яё]+(?:\s+[а-яё]+){1,7})(?=[\s».,;]|$)")]
    private static partial Regex SpecialtyTitle();
    [GeneratedRegex(@"\b(Специалист по компьютерным системам)\b", RegexOptions.IgnoreCase)]
    private static partial Regex QualificationTitle();
    [GeneratedRegex(@"\b20[2-4]\d\b|(?<=_)20[2-4]\d(?=_|$)")]
    private static partial Regex YearNumber();
}
