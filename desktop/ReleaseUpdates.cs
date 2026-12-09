using System.Diagnostics;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;

namespace SpeedMesh;

internal sealed record SpeedMeshRelease(Version Version, Uri Installer, long Size, string Sha256);

internal static class ReleaseUpdates
{
    private const string Repository = "Toadsi/MASH_SpeedUP";
    private const string AssetName = "SpeedMesh-Setup.exe";
    private const long InstallerLimit = 250 * 1024 * 1024;
    private static readonly HttpClient Client = new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        Timeout = TimeSpan.FromSeconds(60)
    };

    static ReleaseUpdates() => Client.DefaultRequestHeaders.UserAgent.ParseAdd("SpeedMesh-Desktop/1.0");

    internal static async Task<SpeedMeshRelease?> CheckAsync(Version current, CancellationToken cancellationToken)
    {
        using var response = await Client.GetAsync($"https://api.github.com/repos/{Repository}/releases/latest", cancellationToken);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(cancellationToken);
        using var document = await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
        return ReadRelease(document.RootElement, current);
    }

    internal static SpeedMeshRelease? ReadRelease(JsonElement release, Version current)
    {
        if (release.GetProperty("draft").GetBoolean() || release.GetProperty("prerelease").GetBoolean()) return null;
        var tag = release.GetProperty("tag_name").GetString() ?? "";
        if (!Version.TryParse(tag.TrimStart('v', 'V'), out var parsed)) return null;
        var version = Normalize(parsed);
        if (version <= Normalize(current)) return null;

        var expected = $"https://github.com/{Repository}/releases/download/{tag}/{AssetName}";
        foreach (var asset in release.GetProperty("assets").EnumerateArray())
        {
            if (asset.GetProperty("name").GetString() != AssetName || asset.GetProperty("state").GetString() != "uploaded") continue;
            if (!string.Equals(asset.GetProperty("browser_download_url").GetString(), expected, StringComparison.OrdinalIgnoreCase)) continue;
            if (!asset.TryGetProperty("digest", out var checksum)) continue;
            var digest = checksum.GetString();
            var size = asset.GetProperty("size").GetInt64();
            if (digest is not { Length: 71 } || !digest.StartsWith("sha256:", StringComparison.Ordinal) ||
                !digest[7..].All(Uri.IsHexDigit) || size <= 0 || size > InstallerLimit) continue;
            return new SpeedMeshRelease(version, new Uri(expected), size, digest[7..]);
        }
        return null;
    }

    internal static async Task<string> DownloadInstallerAsync(SpeedMeshRelease release, CancellationToken cancellationToken)
    {
        var directory = Directory.CreateTempSubdirectory("speedmesh-update-");
        var path = Path.Combine(directory.FullName, AssetName);
        try
        {
            using var response = await OpenAssetAsync(release.Installer, cancellationToken);
            response.EnsureSuccessStatusCode();
            if (response.Content.Headers.ContentLength is { } size && size != release.Size)
                throw new InvalidDataException("Размер установщика отличается от размера, указанного в GitHub Releases.");
            await using var source = await response.Content.ReadAsStreamAsync(cancellationToken);
            await using (var target = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 65536, useAsync: true))
            using (var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256))
            {
                var buffer = new byte[65536];
                long total = 0;
                int bytes;
                while ((bytes = await source.ReadAsync(buffer, cancellationToken)) > 0)
                {
                    total += bytes;
                    if (total > release.Size) throw new InvalidDataException("Получен установщик неожиданного размера.");
                    sha.AppendData(buffer, 0, bytes);
                    await target.WriteAsync(buffer.AsMemory(0, bytes), cancellationToken);
                }
                if (total != release.Size || !string.Equals(Convert.ToHexString(sha.GetHashAndReset()), release.Sha256,
                        StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Не совпала контрольная сумма установщика из GitHub Releases.");
            }
            var info = FileVersionInfo.GetVersionInfo(path);
            if (new Version(info.FileMajorPart, info.FileMinorPart, info.FileBuildPart, info.FilePrivatePart) != release.Version)
                throw new InvalidDataException("Версия установщика не соответствует тегу релиза.");
            return path;
        }
        catch
        {
            File.Delete(path);
            directory.Delete();
            throw;
        }
    }

    private static async Task<HttpResponseMessage> OpenAssetAsync(Uri address, CancellationToken cancellationToken)
    {
        for (var attempt = 0; attempt < 5; attempt++)
        {
            if (address.Scheme != Uri.UriSchemeHttps || !address.IsDefaultPort || address.UserInfo.Length > 0 ||
                address.Host is not ("github.com" or "release-assets.githubusercontent.com" or "objects.githubusercontent.com"))
                throw new InvalidDataException("GitHub перенаправил загрузку на неожиданный адрес.");
            var response = await Client.GetAsync(address, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
            if ((int)response.StatusCode is not (301 or 302 or 303 or 307 or 308)) return response;
            using (response)
            {
                var redirect = response.Headers.Location ?? throw new InvalidDataException("GitHub не указал адрес загрузки.");
                address = new Uri(address, redirect);
            }
        }
        throw new InvalidDataException("Слишком много перенаправлений при загрузке установщика.");
    }

    private static Version Normalize(Version version) =>
        new(version.Major, version.Minor, Math.Max(0, version.Build), Math.Max(0, version.Revision));
}
