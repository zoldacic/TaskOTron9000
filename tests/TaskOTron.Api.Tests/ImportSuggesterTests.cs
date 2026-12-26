using System.Net;
using System.Net.Sockets;
using System.Text.Json;
using Anthropic;
using TaskOTron.Api.Models;
using TaskOTron.Api.Services;

namespace TaskOTron.Api.Tests;

/// <summary>Claude's category suggestions, against a stand-in for the API that replays canned replies.</summary>
public sealed class ImportSuggesterTests : IDisposable
{
    private readonly HttpListener _api = new();
    private readonly string _url;
    private readonly List<JsonElement> _requests = [];

    private static readonly List<Main> Mains =
    [
        new() { Id = "mat", Name = "Mat", Subs = [new Sub { Id = "butik", MainId = "mat", Name = "Matbutik" }] },
        new() { Id = "bil", Name = "Bil", Subs = [new Sub { Id = "tank", MainId = "bil", Name = "Tankning" }] },
    ];

    public ImportSuggesterTests()
    {
        var probe = new TcpListener(IPAddress.Loopback, 0);
        probe.Start();
        _url = $"http://localhost:{((IPEndPoint)probe.LocalEndpoint).Port}/";
        probe.Stop();
        _api.Prefixes.Add(_url);
        _api.Start();
    }

    public void Dispose() => _api.Close();

    private static object Text(string text) => new { type = "text", text, citations = (object?)null };

    private async Task Serve(params (string Stop, object[] Content)[] replies)
    {
        foreach (var (stop, content) in replies)
        {
            var ctx = await _api.GetContextAsync();
            _requests.Add((await JsonDocument.ParseAsync(ctx.Request.InputStream)).RootElement.Clone());
            var body = JsonSerializer.SerializeToUtf8Bytes(new
            {
                id = "msg_1", type = "message", role = "assistant", model = "claude-opus-5-6", content,
                stop_reason = stop, stop_sequence = (string?)null, usage = new { input_tokens = 1, output_tokens = 1 },
            });
            ctx.Response.ContentType = "application/json";
            await ctx.Response.OutputStream.WriteAsync(body);
            ctx.Response.Close();
        }
    }

    private async Task<List<Dtos.ImportSuggestionDto>> Ask(string[] titles, params (string, object[])[] replies)
    {
        var serving = Serve(replies);
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var client = new AnthropicClient { ApiKey = "test", BaseUrl = _url.TrimEnd('/') };
        var result = await ImportSuggester.SuggestAsync(client, Mains, titles, timeout.Token);
        await serving;
        return result;
    }

    [Fact]
    public async Task Maps_codes_to_categories_and_drops_what_does_not_exist()
    {
        const string answer = """
            {"suggestions":[
              {"number":2,"main":"m2","subs":["s2","s99"],"merchant":"OKQ8, bensinstation"},
              {"number":1,"main":"m1","subs":["s1"],"merchant":"Willys"},
              {"number":3,"main":"","subs":[],"merchant":""},
              {"number":4,"main":"m9","subs":[],"merchant":"?"},
              {"number":7,"main":"m1","subs":[],"merchant":"?"}]}
            """;
        var result = await Ask(["WILLYS", "OKQ8", "XYZ", "ABC"], ("end_turn", [Text("Let me see."), Text(answer)]));

        Assert.Equal(["WILLYS", "OKQ8"], result.Select(r => r.Title));
        Assert.Equal(("mat", "butik"), (result[0].MainId, Assert.Single(result[0].CatIds)));
        Assert.Equal(("bil", "tank"), (result[1].MainId, Assert.Single(result[1].CatIds)));
        Assert.Equal("OKQ8, bensinstation", result[1].Merchant);
    }

    [Fact]
    public async Task Sends_the_texts_the_categories_and_the_search_tool()
    {
        await Ask(["WILLYS"], ("end_turn", [Text("""{"suggestions":[]}""")]));

        var req = Assert.Single(_requests);
        var tool = Assert.Single(req.GetProperty("tools").EnumerateArray());
        Assert.Equal("web_search_20260318", tool.GetProperty("type").GetString());
        Assert.Equal("direct", tool.GetProperty("allowed_callers")[0].GetString());
        Assert.Equal("json_schema", req.GetProperty("output_config").GetProperty("format").GetProperty("type").GetString());
        var prompt = req.GetProperty("messages")[0].GetProperty("content").GetString()!.ReplaceLineEndings("\n");
        Assert.Contains("m1: Mat\n  s1: Matbutik\nm2: Bil\n  s2: Tankning\n", prompt);
        Assert.Contains("1: WILLYS\n", prompt);
    }

    [Fact]
    public async Task Resumes_a_paused_search_with_the_turn_sent_back_unchanged()
    {
        var search = new { type = "server_tool_use", id = "srvtoolu_1", name = "web_search", input = new { query = "okq8" }, caller = new { type = "direct" } };
        var result = await Ask(["OKQ8"],
            ("pause_turn", [search]),
            ("end_turn", [Text("""{"suggestions":[{"number":1,"main":"m2","subs":[],"merchant":"OKQ8"}]}""")]));

        Assert.Equal("bil", Assert.Single(result).MainId);
        var echoed = _requests[1].GetProperty("messages")[1];
        Assert.Equal("assistant", echoed.GetProperty("role").GetString());
        Assert.True(JsonElement.DeepEquals(JsonSerializer.SerializeToElement(search), echoed.GetProperty("content")[0]));
    }

    [Theory]
    [InlineData("refusal")]
    [InlineData("max_tokens")]
    [InlineData("schema_enforcement_failed")]
    public async Task An_answer_cut_short_is_an_error(string stop) =>
        await Assert.ThrowsAsync<InvalidOperationException>(() => Ask(["OKQ8"], (stop, [Text("{")])));
}
