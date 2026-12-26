using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Xml.Linq;

namespace ChristmasSIGame
{
    public class QuestionItem
    {
        public int price;
        public string text;
        public string answer;
        public string mediaType; // "", "image", "audio", "video"
        public string mediaUrl;
        public string comment;
    }

    public class ThemeItem
    {
        public string name;
        public List<QuestionItem> questions = new List<QuestionItem>();
    }

    public class RoundItem
    {
        public string name;
        public List<ThemeItem> themes = new List<ThemeItem>();
    }

    public class Participant
    {
        public string id;
        public string name;
        public int score;
    }

    public class ActiveQuestionRef
    {
        public int roundIndex;
        public int themeIndex;
        public int questionIndex;
    }

    public class TimerState
    {
        public int duration = 30;
        public double remaining = 30;
        public bool running = false;
        public long updatedAt = 0;
    }

    public class SoundEvent
    {
        public int id;
        public string name;
        public long ts;
    }

    public class ScoreFxEvent
    {
        public int id;
        public string participantId;
        public int delta;
        public long ts;
    }

    public class ScriptureState
    {
        public int index = 0;
        public int slideIndex = 0;
        public string customTitle = "";
        public string customText = "";
        public double fontScale = 1.15;
    }

    public class GameState
    {
        public string view = "splash"; // splash, board, question, finale
        public string packageName = "Рождество";
        public string packageAuthor = "";
        public string packageFile = "";
        public List<RoundItem> rounds = new List<RoundItem>();
        public int roundIndex = 0;
        public ActiveQuestionRef activeQuestion = null;
        public bool answerRevealed = false;
        public List<string> played = new List<string>();
        public string participantMode = "teams"; // teams | players | hall
        public string hallName = "Общий счёт зала";
        public int hallScore = 0;
        public List<Participant> participants = new List<Participant>();
        public TimerState timer = new TimerState();
        public bool showQrOverlay = false;
        public bool bgmEnabled = false;
        public int bgmTrackIndex = 0;
        public double bgmVolume = 0.38;
        public double sfxVolume = 0.90;
        public SoundEvent lastSound = null;
        public ScoreFxEvent lastScoreFx = null;
        public ScriptureState scripture = new ScriptureState();
        public string prevView = "board";
        public List<string> hostUrls = new List<string>();
        public string primaryHostUrl = "";
        public long serverTime = 0;
    }

    class SseClient
    {
        public TcpClient Tcp;
        public NetworkStream Stream;
        public object WriteLock = new object();
        public bool Alive = true;
    }

    class Program
    {
        static string BaseDir;
        static string PublicDir;
        static string SoundsDir;
        static string PackagesDir;
        static int Port = 8080;

        static readonly object StateLock = new object();
        static GameState State = new GameState();
        static int SoundCounter = 0;
        static int ScoreFxCounter = 0;
        static Dictionary<string, byte[]> CurrentMedia = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);

        static readonly object SseLock = new object();
        static List<SseClient> SseClients = new List<SseClient>();

        static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };

        static long NowMs()
        {
            return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
        }

        static void Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            BaseDir = AppDomain.CurrentDomain.BaseDirectory;
            PublicDir = BaseDir;
            SoundsDir = Path.Combine(BaseDir, "sounds");
            PackagesDir = Path.Combine(BaseDir, "packages");

            if (args.Length > 0)
            {
                int p;
                if (int.TryParse(args[0], out p) && p > 0 && p < 65536) Port = p;
            }

            InitDefaultParticipants();
            LoadInitialPackage();

            TcpListener listener = null;
            for (int tryPort = Port; tryPort < Port + 10; tryPort++)
            {
                try
                {
                    listener = new TcpListener(IPAddress.Any, tryPort);
                    listener.Start();
                    Port = tryPort;
                    break;
                }
                catch
                {
                    listener = null;
                }
            }

            if (listener == null)
            {
                Console.WriteLine("Не удалось запустить сервер ни на одном порту.");
                return;
            }

            RefreshHostUrls();

            // Heartbeat thread for SSE
            var hbThread = new Thread(() =>
            {
                while (true)
                {
                    Thread.Sleep(15000);
                    BroadcastRaw(": ping\n\n");
                }
            });
            hbThread.IsBackground = true;
            hbThread.Start();

            Console.WriteLine("=======================================================");
            Console.WriteLine("  Рождественская Своя Игра — Сервер запущен!");
            Console.WriteLine("=======================================================");
            Console.WriteLine("  Экран проектора:  http://localhost:" + Port + "/");
            Console.WriteLine("  Пульт ведущего:   http://localhost:" + Port + "/host");
            if (State.hostUrls.Count > 0)
            {
                Console.WriteLine("");
                Console.WriteLine("  Для подключения телефона по Wi-Fi:");
                foreach (var u in State.hostUrls)
                    Console.WriteLine("    " + u);
            }
            Console.WriteLine("=======================================================");
            Console.WriteLine("  Не закрывайте это окно во время игры.");

            while (true)
            {
                try
                {
                    var client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
                }
                catch
                {
                    Thread.Sleep(50);
                }
            }
        }

        static void InitDefaultParticipants()
        {
            State.participants = new List<Participant>
            {
                new Participant { id = "p1", name = "Команда 1", score = 0 },
                new Participant { id = "p2", name = "Команда 2", score = 0 },
                new Participant { id = "p3", name = "Команда 3", score = 0 }
            };
        }

        static void RefreshHostUrls()
        {
            var urls = new List<string>();
            try
            {
                foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    string desc = (ni.Description + " " + ni.Name).ToLowerInvariant();
                    if (desc.Contains("virtual") || desc.Contains("vmware") || desc.Contains("vbox") || desc.Contains("hyper-v") || desc.Contains("wsl"))
                        continue;

                    var props = ni.GetIPProperties();
                    foreach (var ua in props.UnicastAddresses)
                    {
                        if (ua.Address.AddressFamily == AddressFamily.InterNetwork)
                        {
                            string ip = ua.Address.ToString();
                            if (ip.StartsWith("127.") || ip.StartsWith("169.254.")) continue;
                            string url = "http://" + ip + ":" + Port + "/host";
                            if (!urls.Contains(url))
                            {
                                if (ip.StartsWith("192.168.")) urls.Insert(0, url);
                                else urls.Add(url);
                            }
                        }
                    }
                }
            }
            catch { }

            if (urls.Count == 0)
            {
                urls.Add("http://localhost:" + Port + "/host");
            }

            State.hostUrls = urls;
            State.primaryHostUrl = urls[0];
        }

        static void LoadInitialPackage()
        {
            if (!Directory.Exists(PackagesDir)) return;
            var files = Directory.GetFiles(PackagesDir, "*.siq");
            if (files.Length > 0)
            {
                try
                {
                    LoadSiqBytes(File.ReadAllBytes(files[0]), Path.GetFileName(files[0]));
                }
                catch (Exception ex)
                {
                    Console.WriteLine("Ошибка загрузки пакета: " + ex.Message);
                }
            }
        }

        static void LoadSiqBytes(byte[] bytes, string fileName)
        {
            var newRounds = new List<RoundItem>();
            var newMedia = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
            string pkgName = Path.GetFileNameWithoutExtension(fileName);
            string pkgAuthor = "";

            using (var ms = new MemoryStream(bytes))
            using (var zip = new ZipArchive(ms, ZipArchiveMode.Read))
            {
                ZipArchiveEntry contentEntry = null;
                foreach (var entry in zip.Entries)
                {
                    if (entry.FullName.Equals("content.xml", StringComparison.OrdinalIgnoreCase))
                    {
                        contentEntry = entry;
                    }
                    else if (entry.Length > 0 && (
                        entry.FullName.StartsWith("Images/", StringComparison.OrdinalIgnoreCase) ||
                        entry.FullName.StartsWith("Audio/", StringComparison.OrdinalIgnoreCase) ||
                        entry.FullName.StartsWith("Video/", StringComparison.OrdinalIgnoreCase)))
                    {
                        using (var es = entry.Open())
                        using (var ems = new MemoryStream())
                        {
                            es.CopyTo(ems);
                            string key = Uri.UnescapeDataString(entry.FullName.Replace('\\', '/'));
                            newMedia[key] = ems.ToArray();
                            string bare = Path.GetFileName(key);
                            if (!string.IsNullOrEmpty(bare))
                                newMedia[bare] = ems.ToArray();
                        }
                    }
                }

                if (contentEntry == null)
                    throw new Exception("В файле .siq не найден content.xml");

                string xmlText;
                using (var sr = new StreamReader(contentEntry.Open(), Encoding.UTF8))
                    xmlText = sr.ReadToEnd();

                var doc = XDocument.Parse(xmlText);
                var root = doc.Root;
                if (root != null)
                {
                    var nameAttr = root.Attribute("name");
                    if (nameAttr != null && !string.IsNullOrWhiteSpace(nameAttr.Value))
                        pkgName = nameAttr.Value.Trim();

                    var authors = root.Descendants().Where(e => e.Name.LocalName == "author").Select(e => e.Value.Trim()).Where(s => s.Length > 0).ToList();
                    if (authors.Count > 0) pkgAuthor = string.Join(", ", authors);

                    var roundEls = root.Descendants().Where(e => e.Name.LocalName == "round");
                    foreach (var rEl in roundEls)
                    {
                        var round = new RoundItem
                        {
                            name = (rEl.Attribute("name") != null ? rEl.Attribute("name").Value : "Раунд").Trim()
                        };

                        var themeEls = rEl.Descendants().Where(e => e.Name.LocalName == "theme");
                        foreach (var tEl in themeEls)
                        {
                            var theme = new ThemeItem
                            {
                                name = (tEl.Attribute("name") != null ? tEl.Attribute("name").Value : "Тема").Trim()
                            };

                            var qEls = tEl.Descendants().Where(e => e.Name.LocalName == "question");
                            foreach (var qEl in qEls)
                            {
                                int price = 100;
                                var pAttr = qEl.Attribute("price");
                                if (pAttr != null) int.TryParse(pAttr.Value, out price);

                                var textParts = new List<string>();
                                string mediaType = "";
                                string mediaUrl = "";

                                // v4 scenario/atom
                                var atoms = qEl.Descendants().Where(e => e.Name.LocalName == "atom").ToList();
                                foreach (var atom in atoms)
                                {
                                    string atype = atom.Attribute("type") != null ? atom.Attribute("type").Value.ToLowerInvariant() : "text";
                                    string val = (atom.Value ?? "").Trim();
                                    if (atype == "marker") continue;
                                    if (atype == "image" || atype == "voice" || atype == "audio" || atype == "video")
                                    {
                                        string mName = val.StartsWith("@") ? val.Substring(1) : val;
                                        mediaType = (atype == "voice") ? "audio" : atype;
                                        mediaUrl = "/api/media/" + Uri.EscapeDataString(mName);
                                    }
                                    else if (!string.IsNullOrWhiteSpace(val))
                                    {
                                        textParts.Add(val);
                                    }
                                }

                                // v5 params/param[@name='question']/item
                                if (atoms.Count == 0)
                                {
                                    var items = qEl.Descendants().Where(e => e.Name.LocalName == "item").ToList();
                                    foreach (var item in items)
                                    {
                                        string itype = item.Attribute("type") != null ? item.Attribute("type").Value.ToLowerInvariant() : "text";
                                        string val = (item.Value ?? "").Trim();
                                        if (itype == "image" || itype == "audio" || itype == "video")
                                        {
                                            mediaType = itype;
                                            mediaUrl = "/api/media/" + Uri.EscapeDataString(val);
                                        }
                                        else if (!string.IsNullOrWhiteSpace(val))
                                        {
                                            textParts.Add(val);
                                        }
                                    }
                                }

                                var rightAnswers = qEl.Descendants().Where(e => e.Name.LocalName == "right")
                                    .SelectMany(r => r.Descendants().Where(a => a.Name.LocalName == "answer"))
                                    .Select(a => a.Value.Trim())
                                    .Where(s => s.Length > 0)
                                    .ToList();

                                string comment = "";
                                var commentEl = qEl.Descendants().FirstOrDefault(e => e.Name.LocalName == "comments");
                                if (commentEl != null) comment = commentEl.Value.Trim();

                                theme.questions.Add(new QuestionItem
                                {
                                    price = price,
                                    text = string.Join("\n", textParts),
                                    answer = rightAnswers.Count > 0 ? string.Join(" / ", rightAnswers) : "(ответ не указан)",
                                    mediaType = mediaType,
                                    mediaUrl = mediaUrl,
                                    comment = comment
                                });
                            }

                            if (theme.questions.Count > 0)
                                round.themes.Add(theme);
                        }

                        if (round.themes.Count > 0)
                            newRounds.Add(round);
                    }
                }
            }

            lock (StateLock)
            {
                CurrentMedia = newMedia;
                State.packageName = pkgName;
                State.packageAuthor = pkgAuthor;
                State.packageFile = fileName;
                State.rounds = newRounds;
                State.roundIndex = 0;
                State.activeQuestion = null;
                State.answerRevealed = false;
                State.played = new List<string>();
                State.timer.running = false;
                State.timer.remaining = State.timer.duration;
                State.timer.updatedAt = NowMs();
            }
        }

        static void HandleClient(TcpClient client)
        {
            bool keepOpenForSse = false;
            try
            {
                client.ReceiveTimeout = 15000;
                var stream = client.GetStream();
                string method, rawPath;
                Dictionary<string, string> headers;
                byte[] body;

                if (!ReadHttpRequest(stream, out method, out rawPath, out headers, out body))
                    return;

                string path = rawPath;
                string query = "";
                int qIdx = rawPath.IndexOf('?');
                if (qIdx >= 0)
                {
                    path = rawPath.Substring(0, qIdx);
                    query = rawPath.Substring(qIdx + 1);
                }

                if (method == "OPTIONS")
                {
                    SendResponse(stream, 204, "No Content", "text/plain", new byte[0]);
                    return;
                }

                if (path == "/api/events" && method == "GET")
                {
                    keepOpenForSse = true;
                    client.ReceiveTimeout = 0;
                    HandleSse(client, stream);
                    return;
                }

                if (path == "/api/state" && method == "GET")
                {
                    string json = SerializeState();
                    SendResponse(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
                    return;
                }

                if (path == "/api/action" && method == "POST")
                {
                    string bodyStr = Encoding.UTF8.GetString(body);
                    ProcessAction(bodyStr);
                    string json = SerializeState();
                    SendResponse(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
                    BroadcastState();
                    return;
                }

                if (path == "/api/upload-siq" && method == "POST")
                {
                    string fileName = "uploaded.siq";
                    foreach (var pair in query.Split('&'))
                    {
                        var kv = pair.Split('=');
                        if (kv.Length == 2 && kv[0] == "name")
                            fileName = Uri.UnescapeDataString(kv[1]);
                    }
                    if (!fileName.EndsWith(".siq", StringComparison.OrdinalIgnoreCase))
                        fileName += ".siq";

                    LoadSiqBytes(body, fileName);
                    try
                    {
                        string safeName = Path.GetFileName(fileName);
                        File.WriteAllBytes(Path.Combine(PackagesDir, safeName), body);
                    }
                    catch { }

                    TriggerSound("round");
                    State.view = "board";
                    string json = SerializeState();
                    SendResponse(stream, 200, "OK", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(json));
                    BroadcastState();
                    return;
                }

                if (path.StartsWith("/api/media/") && method == "GET")
                {
                    string key = Uri.UnescapeDataString(path.Substring("/api/media/".Length));
                    byte[] data = null;
                    lock (StateLock)
                    {
                        if (!CurrentMedia.TryGetValue(key, out data))
                        {
                            string bare = Path.GetFileName(key);
                            CurrentMedia.TryGetValue(bare, out data);
                        }
                    }
                    if (data != null)
                    {
                        SendResponse(stream, 200, "OK", GetMimeType(key), data);
                    }
                    else
                    {
                        SendResponse(stream, 404, "Not Found", "text/plain", Encoding.UTF8.GetBytes("Not Found"));
                    }
                    return;
                }

                if (path.StartsWith("/sounds/") && method == "GET")
                {
                    string rel = Uri.UnescapeDataString(path.Substring("/sounds/".Length));
                    string safe = Path.GetFileName(rel);
                    string full = Path.Combine(SoundsDir, safe);
                    if (File.Exists(full))
                    {
                        SendResponse(stream, 200, "OK", GetMimeType(full), File.ReadAllBytes(full));
                    }
                    else
                    {
                        SendResponse(stream, 404, "Not Found", "text/plain", Encoding.UTF8.GetBytes("Sound not found"));
                    }
                    return;
                }

                // Static files
                if (path == "/" || path == "") path = "/index.html";
                else if (path == "/host" || path == "/host/") path = "/host.html";

                string cleanRel = Uri.UnescapeDataString(path.TrimStart('/')).Replace('/', Path.DirectorySeparatorChar);
                if (cleanRel.Contains(".."))
                {
                    SendResponse(stream, 403, "Forbidden", "text/plain", Encoding.UTF8.GetBytes("Forbidden"));
                    return;
                }

                string filePath = Path.Combine(PublicDir, cleanRel);
                if (File.Exists(filePath))
                {
                    SendResponse(stream, 200, "OK", GetMimeType(filePath), File.ReadAllBytes(filePath));
                }
                else
                {
                    SendResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Страница не найдена"));
                }
            }
            catch (Exception ex)
            {
                if (!keepOpenForSse)
                {
                    try
                    {
                        var stream = client.GetStream();
                        SendResponse(stream, 500, "Internal Server Error", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes(ex.Message));
                    }
                    catch { }
                }
            }
            finally
            {
                if (!keepOpenForSse)
                {
                    try { client.Close(); } catch { }
                }
            }
        }

        static bool ReadHttpRequest(NetworkStream stream, out string method, out string path, out Dictionary<string, string> headers, out byte[] body)
        {
            method = "";
            path = "/";
            headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            body = new byte[0];

            var ms = new MemoryStream();
            var buf = new byte[4096];
            int headerEnd = -1;

            while (headerEnd < 0)
            {
                int read = stream.Read(buf, 0, buf.Length);
                if (read <= 0) return false;
                ms.Write(buf, 0, read);
                byte[] arr = ms.ToArray();
                headerEnd = FindHeaderEnd(arr);
                if (arr.Length > 65536 && headerEnd < 0) return false;
            }

            byte[] all = ms.ToArray();
            string headerText = Encoding.UTF8.GetString(all, 0, headerEnd);
            var lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
            if (lines.Length == 0) return false;

            var reqParts = lines[0].Split(' ');
            if (reqParts.Length < 2) return false;
            method = reqParts[0].ToUpperInvariant();
            path = reqParts[1];

            for (int i = 1; i < lines.Length; i++)
            {
                int idx = lines[i].IndexOf(':');
                if (idx > 0)
                {
                    string k = lines[i].Substring(0, idx).Trim();
                    string v = lines[i].Substring(idx + 1).Trim();
                    headers[k] = v;
                }
            }

            int contentLength = 0;
            if (headers.ContainsKey("Content-Length"))
                int.TryParse(headers["Content-Length"], out contentLength);

            int bodyStart = headerEnd + 4;
            int alreadyRead = all.Length - bodyStart;

            if (contentLength > 0)
            {
                body = new byte[contentLength];
                int copied = Math.Min(alreadyRead, contentLength);
                if (copied > 0) Array.Copy(all, bodyStart, body, 0, copied);
                int total = copied;
                while (total < contentLength)
                {
                    int r = stream.Read(body, total, contentLength - total);
                    if (r <= 0) break;
                    total += r;
                }
            }

            return true;
        }

        static int FindHeaderEnd(byte[] data)
        {
            for (int i = 0; i <= data.Length - 4; i++)
            {
                if (data[i] == 13 && data[i + 1] == 10 && data[i + 2] == 13 && data[i + 3] == 10)
                    return i;
            }
            return -1;
        }

        static void SendResponse(NetworkStream stream, int code, string status, string contentType, byte[] data)
        {
            var sb = new StringBuilder();
            sb.AppendFormat("HTTP/1.1 {0} {1}\r\n", code, status);
            sb.AppendFormat("Content-Type: {0}\r\n", contentType);
            sb.AppendFormat("Content-Length: {0}\r\n", data.Length);
            sb.Append("Cache-Control: no-cache\r\n");
            sb.Append("Access-Control-Allow-Origin: *\r\n");
            sb.Append("Connection: close\r\n\r\n");
            byte[] headerBytes = Encoding.UTF8.GetBytes(sb.ToString());
            stream.Write(headerBytes, 0, headerBytes.Length);
            if (data.Length > 0)
                stream.Write(data, 0, data.Length);
            stream.Flush();
        }

        static void HandleSse(TcpClient tcp, NetworkStream stream)
        {
            string hdr = "HTTP/1.1 200 OK\r\n" +
                         "Content-Type: text/event-stream; charset=utf-8\r\n" +
                         "Cache-Control: no-cache\r\n" +
                         "Connection: keep-alive\r\n" +
                         "Access-Control-Allow-Origin: *\r\n\r\n";
            byte[] hdrBytes = Encoding.UTF8.GetBytes(hdr);
            stream.Write(hdrBytes, 0, hdrBytes.Length);

            var sse = new SseClient { Tcp = tcp, Stream = stream };
            string initPayload = "data: " + SerializeState() + "\n\n";
            byte[] initBytes = Encoding.UTF8.GetBytes(initPayload);
            stream.Write(initBytes, 0, initBytes.Length);
            stream.Flush();

            lock (SseLock)
            {
                SseClients.Add(sse);
            }
        }

        static void BroadcastState()
        {
            string payload = "data: " + SerializeState() + "\n\n";
            BroadcastRaw(payload);
        }

        static void BroadcastRaw(string payload)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(payload);
            List<SseClient> snapshot;
            lock (SseLock)
            {
                snapshot = SseClients.ToList();
            }

            var dead = new List<SseClient>();
            foreach (var c in snapshot)
            {
                try
                {
                    lock (c.WriteLock)
                    {
                        c.Stream.Write(bytes, 0, bytes.Length);
                        c.Stream.Flush();
                    }
                }
                catch
                {
                    c.Alive = false;
                    dead.Add(c);
                    try { c.Tcp.Close(); } catch { }
                }
            }

            if (dead.Count > 0)
            {
                lock (SseLock)
                {
                    foreach (var d in dead) SseClients.Remove(d);
                }
            }
        }

        static string SerializeState()
        {
            lock (StateLock)
            {
                State.serverTime = NowMs();
                return Json.Serialize(State);
            }
        }

        static void TriggerSound(string name)
        {
            if (string.IsNullOrEmpty(name)) return;
            SoundCounter++;
            State.lastSound = new SoundEvent { id = SoundCounter, name = name, ts = NowMs() };
        }

        static double GetCurrentRemaining()
        {
            if (!State.timer.running) return State.timer.remaining;
            double elapsed = (NowMs() - State.timer.updatedAt) / 1000.0;
            return Math.Max(0, State.timer.remaining - elapsed);
        }

        static void ProcessAction(string jsonStr)
        {
            var dict = Json.Deserialize<Dictionary<string, object>>(jsonStr);
            if (dict == null || !dict.ContainsKey("type")) return;
            string type = Convert.ToString(dict["type"]);

            lock (StateLock)
            {
                switch (type)
                {
                    case "start_game":
                        State.view = "board";
                        State.showQrOverlay = false;
                        break;

                    case "set_view":
                        {
                            string v = GetStr(dict, "view", "board");
                            State.view = v;
                            if (v == "board") State.activeQuestion = null;
                        }
                        break;

                    case "set_round":
                        {
                            int idx = GetInt(dict, "roundIndex", 0);
                            if (idx >= 0 && idx < State.rounds.Count)
                            {
                                State.roundIndex = idx;
                                State.activeQuestion = null;
                                State.answerRevealed = false;
                                State.view = "board";
                            }
                        }
                        break;

                    case "open_question":
                        {
                            int r = GetInt(dict, "roundIndex", State.roundIndex);
                            int t = GetInt(dict, "themeIndex", 0);
                            int q = GetInt(dict, "questionIndex", 0);
                            if (r >= 0 && r < State.rounds.Count &&
                                t >= 0 && t < State.rounds[r].themes.Count &&
                                q >= 0 && q < State.rounds[r].themes[t].questions.Count)
                            {
                                State.roundIndex = r;
                                State.activeQuestion = new ActiveQuestionRef { roundIndex = r, themeIndex = t, questionIndex = q };
                                State.answerRevealed = false;
                                State.view = "question";
                                State.timer.running = false;
                                State.timer.remaining = State.timer.duration;
                                State.timer.updatedAt = NowMs();
                            }
                        }
                        break;

                    case "close_question":
                        {
                            bool markPlayed = GetBool(dict, "markPlayed", true);
                            if (markPlayed && State.activeQuestion != null)
                            {
                                string key = State.activeQuestion.roundIndex + "-" + State.activeQuestion.themeIndex + "-" + State.activeQuestion.questionIndex;
                                if (!State.played.Contains(key)) State.played.Add(key);
                            }
                            State.activeQuestion = null;
                            State.answerRevealed = false;
                            State.timer.running = false;
                            State.view = "board";
                        }
                        break;

                    case "toggle_played":
                        {
                            string key = GetStr(dict, "key", "");
                            if (!string.IsNullOrEmpty(key))
                            {
                                if (State.played.Contains(key)) State.played.Remove(key);
                                else State.played.Add(key);
                            }
                        }
                        break;

                    case "reveal_answer":
                        {
                            bool rev = GetBool(dict, "revealed", true);
                            State.answerRevealed = rev;
                            if (rev)
                            {
                                State.timer.remaining = GetCurrentRemaining();
                                State.timer.running = false;
                                State.timer.updatedAt = NowMs();
                            }
                        }
                        break;

                    case "timer_start":
                        {
                            double rem = GetCurrentRemaining();
                            if (rem <= 0.1) rem = State.timer.duration;
                            State.timer.remaining = rem;
                            State.timer.running = true;
                            State.timer.updatedAt = NowMs();
                        }
                        break;

                    case "timer_pause":
                        {
                            State.timer.remaining = GetCurrentRemaining();
                            State.timer.running = false;
                            State.timer.updatedAt = NowMs();
                        }
                        break;

                    case "timer_reset":
                        {
                            State.timer.remaining = State.timer.duration;
                            State.timer.running = false;
                            State.timer.updatedAt = NowMs();
                        }
                        break;

                    case "timer_set_duration":
                        {
                            int dur = Math.Max(5, Math.Min(300, GetInt(dict, "duration", 30)));
                            State.timer.duration = dur;
                            State.timer.remaining = dur;
                            State.timer.running = false;
                            State.timer.updatedAt = NowMs();
                        }
                        break;

                    case "score_delta":
                        {
                            string pid = GetStr(dict, "participantId", "");
                            int delta = GetInt(dict, "delta", 0);
                            if (pid == "__hall__")
                            {
                                State.hallScore += delta;
                                ScoreFxCounter++;
                                State.lastScoreFx = new ScoreFxEvent { id = ScoreFxCounter, participantId = "__hall__", delta = delta, ts = NowMs() };
                            }
                            else
                            {
                                var p = State.participants.FirstOrDefault(x => x.id == pid);
                                if (p != null)
                                {
                                    p.score += delta;
                                    ScoreFxCounter++;
                                    State.lastScoreFx = new ScoreFxEvent { id = ScoreFxCounter, participantId = pid, delta = delta, ts = NowMs() };
                                }
                            }
                        }
                        break;

                    case "score_set":
                        {
                            string pid = GetStr(dict, "participantId", "");
                            int sc = GetInt(dict, "score", 0);
                            if (pid == "__hall__") State.hallScore = sc;
                            else
                            {
                                var p = State.participants.FirstOrDefault(x => x.id == pid);
                                if (p != null) p.score = sc;
                            }
                        }
                        break;

                    case "add_participant":
                        {
                            if (State.participants.Count < 12)
                            {
                                string prefix = State.participantMode == "players" ? "Игрок " : "Команда ";
                                string name = GetStr(dict, "name", prefix + (State.participants.Count + 1));
                                State.participants.Add(new Participant
                                {
                                    id = "p" + NowMs() + "_" + State.participants.Count,
                                    name = name,
                                    score = 0
                                });
                            }
                        }
                        break;

                    case "remove_participant":
                        {
                            string pid = GetStr(dict, "participantId", "");
                            if (State.participants.Count > 1)
                                State.participants.RemoveAll(x => x.id == pid);
                        }
                        break;

                    case "rename_participant":
                        {
                            string pid = GetStr(dict, "participantId", "");
                            string name = GetStr(dict, "name", "").Trim();
                            if (pid == "__hall__" && name.Length > 0) State.hallName = name;
                            else
                            {
                                var p = State.participants.FirstOrDefault(x => x.id == pid);
                                if (p != null && name.Length > 0) p.name = name;
                            }
                        }
                        break;

                    case "set_participant_mode":
                        {
                            string mode = GetStr(dict, "mode", "teams");
                            if (mode == "teams" || mode == "players" || mode == "hall")
                            {
                                if (mode == "teams" || mode == "players")
                                {
                                    string newPrefix = mode == "players" ? "Игрок " : "Команда ";
                                    foreach (var p in State.participants)
                                    {
                                        if (p.name.StartsWith("Команда ") && newPrefix == "Игрок ")
                                            p.name = "Игрок " + p.name.Substring(8);
                                        else if (p.name.StartsWith("Игрок ") && newPrefix == "Команда ")
                                            p.name = "Команда " + p.name.Substring(6);
                                    }
                                }
                                State.participantMode = mode;
                            }
                        }
                        break;

                    case "toggle_qr":
                        State.showQrOverlay = dict.ContainsKey("show") ? GetBool(dict, "show", !State.showQrOverlay) : !State.showQrOverlay;
                        break;

                    case "set_audio":
                        if (dict.ContainsKey("bgmEnabled")) State.bgmEnabled = GetBool(dict, "bgmEnabled", State.bgmEnabled);
                        if (dict.ContainsKey("bgmTrackIndex")) State.bgmTrackIndex = Math.Max(0, GetInt(dict, "bgmTrackIndex", State.bgmTrackIndex));
                        if (dict.ContainsKey("bgmVolume")) State.bgmVolume = Math.Max(0, Math.Min(1, GetDouble(dict, "bgmVolume", State.bgmVolume)));
                        if (dict.ContainsKey("sfxVolume")) State.sfxVolume = Math.Max(0, Math.Min(1, GetDouble(dict, "sfxVolume", State.sfxVolume)));
                        break;

                    case "play_sound":
                        TriggerSound(GetStr(dict, "name", ""));
                        break;

                    case "stop_sound":
                        TriggerSound("__stop__");
                        break;

                    case "reset_game":
                        State.roundIndex = 0;
                        State.activeQuestion = null;
                        State.answerRevealed = false;
                        State.played.Clear();
                        State.hallScore = 0;
                        foreach (var p in State.participants) p.score = 0;
                        State.timer.running = false;
                        State.timer.remaining = State.timer.duration;
                        State.timer.updatedAt = NowMs();
                        State.view = "board";
                        break;

                    case "edit_question":
                        {
                            int r = GetInt(dict, "roundIndex", -1);
                            int t = GetInt(dict, "themeIndex", -1);
                            int q = GetInt(dict, "questionIndex", -1);
                            if (r >= 0 && r < State.rounds.Count && t >= 0 && t < State.rounds[r].themes.Count && q >= 0 && q < State.rounds[r].themes[t].questions.Count)
                            {
                                var item = State.rounds[r].themes[t].questions[q];
                                if (dict.ContainsKey("price")) item.price = GetInt(dict, "price", item.price);
                                if (dict.ContainsKey("text")) item.text = GetStr(dict, "text", item.text);
                                if (dict.ContainsKey("answer")) item.answer = GetStr(dict, "answer", item.answer);
                            }
                        }
                        break;

                    case "add_question":
                        {
                            int r = GetInt(dict, "roundIndex", -1);
                            int t = GetInt(dict, "themeIndex", -1);
                            if (r >= 0 && r < State.rounds.Count && t >= 0 && t < State.rounds[r].themes.Count)
                            {
                                var qs = State.rounds[r].themes[t].questions;
                                int nextP = qs.Count > 0 ? qs[qs.Count - 1].price + 100 : 100;
                                qs.Add(new QuestionItem
                                {
                                    price = GetInt(dict, "price", nextP),
                                    text = GetStr(dict, "text", "Новый вопрос"),
                                    answer = GetStr(dict, "answer", "Ответ"),
                                    mediaType = "",
                                    mediaUrl = "",
                                    comment = ""
                                });
                            }
                        }
                        break;

                    case "delete_question":
                        {
                            int r = GetInt(dict, "roundIndex", -1);
                            int t = GetInt(dict, "themeIndex", -1);
                            int q = GetInt(dict, "questionIndex", -1);
                            if (r >= 0 && r < State.rounds.Count && t >= 0 && t < State.rounds[r].themes.Count && State.rounds[r].themes[t].questions.Count > 1 && q >= 0 && q < State.rounds[r].themes[t].questions.Count)
                            {
                                State.rounds[r].themes[t].questions.RemoveAt(q);
                                State.activeQuestion = null;
                            }
                        }
                        break;

                    case "rename_theme":
                        {
                            int r = GetInt(dict, "roundIndex", -1);
                            int t = GetInt(dict, "themeIndex", -1);
                            string nm = GetStr(dict, "name", "").Trim();
                            if (r >= 0 && r < State.rounds.Count && t >= 0 && t < State.rounds[r].themes.Count && nm.Length > 0)
                                State.rounds[r].themes[t].name = nm;
                        }
                        break;

                    case "add_theme":
                        {
                            int r = GetInt(dict, "roundIndex", -1);
                            if (r >= 0 && r < State.rounds.Count)
                            {
                                string nm = GetStr(dict, "name", "Новая тема").Trim();
                                if (nm.Length == 0) nm = "Новая тема";
                                var th = new ThemeItem { name = nm };
                                th.questions.Add(new QuestionItem { price = 100, text = "Вопрос на 100", answer = "Ответ", mediaType = "", mediaUrl = "", comment = "" });
                                th.questions.Add(new QuestionItem { price = 200, text = "Вопрос на 200", answer = "Ответ", mediaType = "", mediaUrl = "", comment = "" });
                                th.questions.Add(new QuestionItem { price = 300, text = "Вопрос на 300", answer = "Ответ", mediaType = "", mediaUrl = "", comment = "" });
                                State.rounds[r].themes.Add(th);
                            }
                        }
                        break;

                    case "delete_theme":
                        {
                            int r = GetInt(dict, "roundIndex", -1);
                            int t = GetInt(dict, "themeIndex", -1);
                            if (r >= 0 && r < State.rounds.Count && State.rounds[r].themes.Count > 1 && t >= 0 && t < State.rounds[r].themes.Count)
                            {
                                State.rounds[r].themes.RemoveAt(t);
                                State.activeQuestion = null;
                            }
                        }
                        break;

                    case "show_scripture":
                        {
                            if (State.view != "scripture") State.prevView = string.IsNullOrEmpty(State.view) ? "board" : State.view;
                            if (State.scripture == null) State.scripture = new ScriptureState();
                            if (dict.ContainsKey("index"))
                            {
                                State.scripture.index = GetInt(dict, "index", 0);
                                State.scripture.customTitle = "";
                                State.scripture.customText = "";
                            }
                            if (dict.ContainsKey("slideIndex")) State.scripture.slideIndex = Math.Max(0, GetInt(dict, "slideIndex", 0));
                            if (dict.ContainsKey("fontScale")) State.scripture.fontScale = Math.Max(0.7, Math.Min(1.8, GetDouble(dict, "fontScale", 1.15)));
                            if (dict.ContainsKey("customTitle") || dict.ContainsKey("customText"))
                            {
                                State.scripture.customTitle = GetStr(dict, "customTitle", "");
                                State.scripture.customText = GetStr(dict, "customText", "");
                            }
                            State.view = "scripture";
                        }
                        break;

                    case "set_scripture_scale":
                        {
                            if (State.scripture == null) State.scripture = new ScriptureState();
                            State.scripture.fontScale = Math.Max(0.7, Math.Min(1.8, GetDouble(dict, "fontScale", 1.15)));
                        }
                        break;

                    case "hide_scripture":
                        {
                            if (State.view == "scripture")
                                State.view = (!string.IsNullOrEmpty(State.prevView) && State.prevView != "scripture") ? State.prevView : "board";
                        }
                        break;
                }
            }
        }

        static string GetStr(Dictionary<string, object> d, string k, string def)
        {
            if (!d.ContainsKey(k) || d[k] == null) return def;
            return Convert.ToString(d[k]);
        }

        static int GetInt(Dictionary<string, object> d, string k, int def)
        {
            if (!d.ContainsKey(k) || d[k] == null) return def;
            int v;
            return int.TryParse(Convert.ToString(d[k]), out v) ? v : def;
        }

        static double GetDouble(Dictionary<string, object> d, string k, double def)
        {
            if (!d.ContainsKey(k) || d[k] == null) return def;
            try { return Convert.ToDouble(d[k], System.Globalization.CultureInfo.InvariantCulture); }
            catch { return def; }
        }

        static bool GetBool(Dictionary<string, object> d, string k, bool def)
        {
            if (!d.ContainsKey(k) || d[k] == null) return def;
            try { return Convert.ToBoolean(d[k]); }
            catch { return def; }
        }

        static string GetMimeType(string file)
        {
            string ext = Path.GetExtension(file).ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".svg": return "image/svg+xml";
                case ".png": return "image/png";
                case ".jpg":
                case ".jpeg": return "image/jpeg";
                case ".gif": return "image/gif";
                case ".webp": return "image/webp";
                case ".wav": return "audio/wav";
                case ".mp3": return "audio/mpeg";
                case ".ogg": return "audio/ogg";
                case ".mp4": return "video/mp4";
                default: return "application/octet-stream";
            }
        }
    }
}
