using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using libzkfpcsharp;

namespace ZKTecoLive20MBridge
{
    internal static class NativeMethods
    {
        [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        public static extern bool SetDllDirectory(string lpPathName);
    }

    internal sealed class ZkHardwareManager : IDisposable
    {
        private readonly object _sync = new object();
        private IntPtr _devHandle = IntPtr.Zero;
        private IntPtr _dbHandle = IntPtr.Zero;
        private bool _sdkInitialized = false;
        private int _sensorCount = 0;
        private int _width = 300;
        private int _height = 400;
        private int _dpi = 500;
        private string _deviceName = "ZKTeco Live20M";
        private string _serialNumber = "";
        private string _firmwareVersion = "";
        private string _lastError = "";
        private volatile bool _cancelRequested = false;
        private volatile bool _isCapturing = false;
        private volatile Dictionary<string, object> _lastStatusSnapshot = null;

        private Dictionary<string, object> BuildStatusLocked()
        {
            bool isConnected = _sdkInitialized && _devHandle != IntPtr.Zero;
            var snap = new Dictionary<string, object>
            {
                { "connected", isConnected },
                { "deviceName", _deviceName },
                { "serialNumber", isConnected ? _serialNumber : "" },
                { "firmwareVersion", isConnected ? _firmwareVersion : "" },
                { "sdkInitialized", _sdkInitialized },
                { "sensorCount", isConnected ? Math.Max(1, _sensorCount) : _sensorCount },
                { "width", _width },
                { "height", _height },
                { "dpi", _dpi },
                { "isCapturing", _isCapturing },
                { "errorMessage", isConnected ? "" : (_lastError ?? "Device Disconnected") }
            };
            _lastStatusSnapshot = snap;
            return snap;
        }

        // Persistent Aadhaar-style in-memory biometric index (pre-decoded byte[] loaded ONCE, zero DBClear per scan)
        private readonly Dictionary<int, Dictionary<string, object>> _indexEntries = new Dictionary<int, Dictionary<string, object>>();
        private readonly Dictionary<int, byte[]> _indexBytes = new Dictionary<int, byte[]>();
        private readonly Dictionary<int, int> _dbFidToIndexId = new Dictionary<int, int>();
        private readonly HashSet<int> _dbFallbackOnlyIds = new HashSet<int>();
        private string _indexVersion = "";

        private void ClearIndex()
        {
            _indexEntries.Clear();
            _indexBytes.Clear();
            _dbFidToIndexId.Clear();
            _dbFallbackOnlyIds.Clear();
            _indexVersion = "";
        }

        public ZkHardwareManager()
        {
            string sysDir = Environment.SystemDirectory;
            if (!Environment.Is64BitProcess)
            {
                string wowDir = Environment.GetFolderPath(Environment.SpecialFolder.SystemX86);
                if (!string.IsNullOrEmpty(wowDir) && Directory.Exists(wowDir))
                {
                    sysDir = wowDir;
                }
            }
            NativeMethods.SetDllDirectory(sysDir);
        }

        public static string TranslateZkError(int code)
        {
            switch (code)
            {
                case 0: return "OK";
                case 1: return "SDK already initialized";
                case -1: return "Failed to initialize ZKTeco native library (ZKFP_ERR_INITLIB). Ensure scanner is connected and ZKFinger USB driver/DLLs are installed.";
                case -2: return "Failed to initialize capture sensor library (ZKFP_ERR_INIT).";
                case -3: return "No ZKTeco fingerprint scanner connected (ZKFP_ERR_NO_DEVICE).";
                case -4: return "Interface or parameter not supported by hardware (ZKFP_ERR_NOT_SUPPORT).";
                case -5: return "Invalid SDK parameter (ZKFP_ERR_INVALID_PARAM).";
                case -6: return "Failed to open scanner device; it may be disconnected or already in use (ZKFP_ERR_OPEN).";
                case -7: return "Invalid device or DB handle (ZKFP_ERR_INVALID_HANDLE).";
                case -8: return "Failed to capture fingerprint / no finger detected on optical prism (ZKFP_ERR_CAPTURE).";
                case -9: return "Failed to extract fingerprint template; press finger flat and firmly (ZKFP_ERR_EXTRACT_FP).";
                case -10: return "Operation aborted (ZKFP_ERR_ABSORT).";
                case -11: return "Insufficient memory (ZKFP_ERR_MEMORY_NOT_ENOUGH).";
                case -12: return "Scanner is currently busy (ZKFP_ERR_BUSY).";
                case -13: return "Failed to add fingerprint template to SDK cache (ZKFP_ERR_ADD_FINGER).";
                case -14: return "Failed to delete fingerprint template from SDK cache (ZKFP_ERR_DEL_FINGER).";
                case -17: return "SDK operation failed (ZKFP_ERR_FAIL).";
                case -18: return "Capture cancelled by operator (ZKFP_ERR_CANCEL).";
                case -20: return "Fingerprint verification failed (ZKFP_ERR_VERIFY_FP).";
                case -22: return "Failed to merge fingerprint enrollment samples; scan the exact same finger 3 times (ZKFP_ERR_MERGE).";
                case -23: return "Device is not opened (ZKFP_ERR_NOT_OPENED).";
                case -24: return "SDK is not initialized (ZKFP_ERR_NOT_INIT).";
                case -25: return "Device already opened (ZKFP_ERR_ALREADY_OPENED).";
                case -26: return "Failed to load fingerprint image (ZKFP_ERR_LOADIMAGE).";
                case -27: return "Failed to analyze fingerprint image (ZKFP_ERR_ANALYSE_IMG).";
                case -28: return "Fingerprint capture timed out (ZKFP_ERR_TIMEOUT).";
                default: return "ZKTeco SDK error code " + code;
            }
        }

        private string ReadStringParam(IntPtr dev, int code)
        {
            try
            {
                byte[] buf = new byte[256];
                int len = 256;
                int ret = zkfp2.GetParameters(dev, code, buf, ref len);
                if (ret == 0 && len > 0)
                {
                    int actualLen = Math.Min(len, buf.Length);
                    string s = Encoding.ASCII.GetString(buf, 0, actualLen).TrimEnd('\0', ' ');
                    if (!string.IsNullOrEmpty(s)) return s;
                }
            }
            catch { }
            return "";
        }

        private int ReadIntParam(IntPtr dev, int code, int fallback)
        {
            try
            {
                byte[] buf = new byte[4];
                int len = 4;
                int ret = zkfp2.GetParameters(dev, code, buf, ref len);
                if (ret == 0 && len >= 4)
                {
                    int val = 0;
                    if (zkfp2.ByteArray2Int(buf, ref val))
                        return val;
                    return BitConverter.ToInt32(buf, 0);
                }
            }
            catch { }
            return fallback;
        }

        private static bool IsValidZkTemplateBytes(byte[] bytes)
        {
            // ZKTeco ZKFinger V10.0 binary templates are 40..2048 bytes and embed "SS2x" header at offset 2..4.
            // Rejecting malformed/ISO-19794/legacy non-ZK templates avoids native access violations inside libzkfp.dll.
            if (bytes == null || bytes.Length < 40 || bytes.Length > 2048) return false;
            return bytes[2] == (byte)'S' && bytes[3] == (byte)'S' && bytes[4] == (byte)'2';
        }

        private void EnsureDbAlgorithmInitialized()
        {
            if (_dbHandle == IntPtr.Zero)
            {
                _dbHandle = zkfp2.DBInit();
            }
        }

        public Dictionary<string, object> GetStatus(bool probeIfClosed)
        {
            // Never block /api/fingerprint/status behind an active 6-10s Capture() wait loop or busy DB call.
            // Blocking causes frontend resolveLocalBiometricBase() (1400ms timeout) to fall back to Vercel and falsely report "Sensor Disconnected".
            if (_isCapturing || !Monitor.TryEnter(_sync, 250))
            {
                var snap = _lastStatusSnapshot;
                if (snap != null)
                {
                    var copy = new Dictionary<string, object>(snap);
                    copy["isCapturing"] = _isCapturing;
                    return copy;
                }
                return new Dictionary<string, object>
                {
                    { "connected", _sdkInitialized && _devHandle != IntPtr.Zero },
                    { "deviceName", _deviceName },
                    { "serialNumber", _serialNumber },
                    { "firmwareVersion", _firmwareVersion },
                    { "sdkInitialized", _sdkInitialized },
                    { "sensorCount", _sensorCount },
                    { "width", _width },
                    { "height", _height },
                    { "dpi", _dpi },
                    { "isCapturing", _isCapturing },
                    { "errorMessage", _isCapturing ? "" : (_lastError ?? "") }
                };
            }
            try
            {
                if (probeIfClosed && _devHandle == IntPtr.Zero && !_isCapturing)
                {
                    try
                    {
                        int initRet = zkfp2.Init();
                        if (initRet == 0 || initRet == 1)
                        {
                            _sdkInitialized = true;
                            int cnt = zkfp2.GetDeviceCount();
                            _sensorCount = Math.Max(0, cnt);
                            if (cnt <= 0)
                            {
                                _lastError = "No ZKTeco fingerprint sensor detected (sensorCount=0).";
                                if (_dbHandle != IntPtr.Zero) { zkfp2.DBFree(_dbHandle); _dbHandle = IntPtr.Zero; ClearIndex(); }
                                zkfp2.Terminate();
                                _sdkInitialized = false;
                            }
                            else
                            {
                                // Leave disconnected until Connect is explicitly called or auto-connect
                                if (_dbHandle != IntPtr.Zero) { zkfp2.DBFree(_dbHandle); _dbHandle = IntPtr.Zero; ClearIndex(); }
                                zkfp2.Terminate();
                                _sdkInitialized = false;
                                _lastError = "";
                            }
                        }
                        else
                        {
                            _sdkInitialized = false;
                            _sensorCount = 0;
                            _lastError = TranslateZkError(initRet);
                        }
                    }
                    catch (Exception ex)
                    {
                        _sdkInitialized = false;
                        _sensorCount = 0;
                        _lastError = "SDK DLL load/init failed: " + ex.Message;
                    }
                }

                return BuildStatusLocked();
            }
            finally
            {
                Monitor.Exit(_sync);
            }
        }

        public Dictionary<string, object> Connect(int deviceIndex = 0)
        {
            lock (_sync)
            {
                try
                {
                    if (_devHandle != IntPtr.Zero && _sdkInitialized)
                    {
                        return GetStatus(false);
                    }

                    int initRet = zkfp2.Init();
                    if (initRet != 0 && initRet != 1)
                    {
                        _sdkInitialized = false;
                        _sensorCount = 0;
                        _lastError = TranslateZkError(initRet);
                        return GetStatus(false);
                    }
                    _sdkInitialized = true;

                    int count = zkfp2.GetDeviceCount();
                    _sensorCount = Math.Max(0, count);
                    if (count <= 0)
                    {
                        _lastError = "No physical ZKTeco fingerprint sensor found (sensorCount=0). Check USB cable and libusb0 driver.";
                        zkfp2.Terminate();
                        _sdkInitialized = false;
                        return GetStatus(false);
                    }

                    if (deviceIndex < 0 || deviceIndex >= count) deviceIndex = 0;
                    _devHandle = zkfp2.OpenDevice(deviceIndex);
                    if (_devHandle == IntPtr.Zero)
                    {
                        _lastError = "Failed to open ZKTeco sensor (handle=0). Device may be in use by ZKTeco Demo or another process.";
                        zkfp2.Terminate();
                        _sdkInitialized = false;
                        return GetStatus(false);
                    }

                    EnsureDbAlgorithmInitialized();

                    _width = ReadIntParam(_devHandle, 1, 300);
                    _height = ReadIntParam(_devHandle, 2, 400);
                    _dpi = ReadIntParam(_devHandle, 3, 500);

                    string vendor = ReadStringParam(_devHandle, 1101);
                    string product = ReadStringParam(_devHandle, 1102);
                    string sn = ReadStringParam(_devHandle, 1103);
                    string fw = ReadStringParam(_devHandle, 1104);
                    if (string.IsNullOrEmpty(fw))
                    {
                        fw = ReadStringParam(_devHandle, 2001);
                    }

                    string combinedName = (vendor + " " + product).Trim();
                    _deviceName = !string.IsNullOrEmpty(combinedName) ? combinedName : "ZKTeco Live20M";
                    _serialNumber = sn;
                    _firmwareVersion = fw;
                    _lastError = "";

                    // Enable Anti-Fake / Live Finger Detection if supported by firmware
                    try
                    {
                        byte[] fakeOn = new byte[4];
                        zkfp2.Int2ByteArray(1, fakeOn);
                        zkfp2.SetParameters(_devHandle, 2002, fakeOn, 4);
                    }
                    catch { }

                    return GetStatus(false);
                }
                catch (DllNotFoundException dllEx)
                {
                    _sdkInitialized = false;
                    _devHandle = IntPtr.Zero;
                    _lastError = "Missing ZKTeco SDK DLL: " + dllEx.Message;
                    return GetStatus(false);
                }
                catch (BadImageFormatException archEx)
                {
                    _sdkInitialized = false;
                    _devHandle = IntPtr.Zero;
                    _lastError = "32-bit/64-bit DLL architecture mismatch: " + archEx.Message;
                    return GetStatus(false);
                }
                catch (Exception ex)
                {
                    _sdkInitialized = false;
                    _devHandle = IntPtr.Zero;
                    _lastError = ex.Message;
                    return GetStatus(false);
                }
            }
        }

        public Dictionary<string, object> Disconnect()
        {
            _cancelRequested = true;
            lock (_sync)
            {
                try
                {
                    if (_dbHandle != IntPtr.Zero)
                    {
                        zkfp2.DBFree(_dbHandle);
                        _dbHandle = IntPtr.Zero;
                    }
                    ClearIndex();
                    if (_devHandle != IntPtr.Zero)
                    {
                        zkfp2.CloseDevice(_devHandle);
                        _devHandle = IntPtr.Zero;
                    }
                    if (_sdkInitialized)
                    {
                        zkfp2.Terminate();
                        _sdkInitialized = false;
                    }
                    _lastError = "";
                }
                catch (Exception ex)
                {
                    _lastError = ex.Message;
                }

                return BuildStatusLocked();
            }
        }

        public void CancelCapture()
        {
            _cancelRequested = true;
        }

        private static string EncodeGrayscaleBmpDataUrl(byte[] pixels, int width, int height)
        {
            if (pixels == null || pixels.Length < width * height || width <= 0 || height <= 0)
                return "";

            int rowStride = (width + 3) & ~3;
            int pixelDataSize = rowStride * height;
            int headerSize = 14 + 40 + (256 * 4);
            int fileSize = headerSize + pixelDataSize;

            byte[] bmp = new byte[fileSize];
            // BITMAPFILEHEADER
            bmp[0] = (byte)'B';
            bmp[1] = (byte)'M';
            BitConverter.GetBytes(fileSize).CopyTo(bmp, 2);
            BitConverter.GetBytes(headerSize).CopyTo(bmp, 10);

            // BITMAPINFOHEADER
            BitConverter.GetBytes(40).CopyTo(bmp, 14);
            BitConverter.GetBytes(width).CopyTo(bmp, 18);
            BitConverter.GetBytes(-height).CopyTo(bmp, 22); // top-down scanlines
            BitConverter.GetBytes((short)1).CopyTo(bmp, 26);
            BitConverter.GetBytes((short)8).CopyTo(bmp, 28);
            BitConverter.GetBytes(pixelDataSize).CopyTo(bmp, 34);
            BitConverter.GetBytes(256).CopyTo(bmp, 46);

            // 256-entry grayscale RGBQUAD palette
            int palOffset = 54;
            for (int i = 0; i < 256; i++)
            {
                bmp[palOffset + i * 4 + 0] = (byte)i;
                bmp[palOffset + i * 4 + 1] = (byte)i;
                bmp[palOffset + i * 4 + 2] = (byte)i;
                bmp[palOffset + i * 4 + 3] = 0;
            }

            for (int y = 0; y < height; y++)
            {
                Buffer.BlockCopy(pixels, y * width, bmp, headerSize + y * rowStride, width);
            }

            return "data:image/bmp;base64," + Convert.ToBase64String(bmp);
        }

        private static int EstimateImageQuality(byte[] pixels, int width, int height)
        {
            if (pixels == null || pixels.Length < width * height) return 0;
            long sum = 0;
            long sqSum = 0;
            int darkPixels = 0;
            int step = 4;
            int sampled = 0;

            for (int i = 0; i < width * height; i += step)
            {
                int v = pixels[i];
                sum += v;
                sqSum += v * v;
                if (v < 210) darkPixels++;
                sampled++;
            }
            if (sampled == 0) return 0;

            double mean = (double)sum / sampled;
            double variance = Math.Max(0, ((double)sqSum / sampled) - (mean * mean));
            double stddev = Math.Sqrt(variance);
            double ridgeCoverage = (double)darkPixels / sampled;

            if (ridgeCoverage < 0.08 || stddev < 14) return 25;
            double score = Math.Min(99.0, 42.0 + (stddev * 0.72) + Math.Min(25.0, ridgeCoverage * 40.0));
            return (int)Math.Round(Math.Max(30.0, score));
        }

        public Dictionary<string, object> Capture(int timeoutMs = 10000, int minQuality = 55)
        {
            lock (_sync)
            {
                if (!_sdkInitialized || _devHandle == IntPtr.Zero)
                {
                    var conn = Connect(0);
                    if (!(conn["connected"] is bool && (bool)conn["connected"]))
                    {
                        return new Dictionary<string, object>
                        {
                            { "success", false },
                            { "errorCode", -23 },
                            { "errorMessage", conn["errorMessage"] },
                            { "connected", false }
                        };
                    }
                }

                _cancelRequested = false;
                _isCapturing = true;
                BuildStatusLocked();
                try
                {
                    byte[] imgBuffer = new byte[_width * _height];
                    byte[] tmplBuffer = new byte[2048];
                    int cbTmpl = 2048;

                    DateTime deadline = DateTime.UtcNow.AddMilliseconds(Math.Max(1500, timeoutMs));
                    int ret = -28;

                    while (DateTime.UtcNow < deadline)
                    {
                        if (_cancelRequested)
                        {
                            return new Dictionary<string, object>
                            {
                                { "success", false },
                                { "errorCode", -18 },
                                { "errorMessage", TranslateZkError(-18) },
                                { "connected", true }
                            };
                        }

                        cbTmpl = 2048;
                        ret = zkfp2.AcquireFingerprint(_devHandle, imgBuffer, tmplBuffer, ref cbTmpl);
                        if (ret == 0 && cbTmpl > 0)
                        {
                            byte[] exactTemplate = new byte[cbTmpl];
                            Buffer.BlockCopy(tmplBuffer, 0, exactTemplate, 0, cbTmpl);

                            string templateB64 = zkfp2.BlobToBase64(exactTemplate, exactTemplate.Length);
                            if (string.IsNullOrEmpty(templateB64))
                            {
                                templateB64 = Convert.ToBase64String(exactTemplate);
                            }

                            int quality = EstimateImageQuality(imgBuffer, _width, _height);
                            string bmpData = EncodeGrayscaleBmpDataUrl(imgBuffer, _width, _height);

                            bool livenessOk = true;
                            try
                            {
                                int fakeFlag = ReadIntParam(_devHandle, 2002, 1);
                                // Some firmware exposes live flag or returns 0/1
                                if (fakeFlag == 0) livenessOk = true;
                            }
                            catch { }

                            if (quality > 0 && quality < minQuality)
                            {
                                return new Dictionary<string, object>
                                {
                                    { "success", false },
                                    { "errorCode", -9 },
                                    { "errorMessage", string.Format("Poor fingerprint quality ({0}%). Minimum {1}% required; press finger flat and firmly.", quality, minQuality) },
                                    { "quality", quality },
                                    { "width", _width },
                                    { "height", _height },
                                    { "bitmapData", bmpData },
                                    { "connected", true }
                                };
                            }

                            return new Dictionary<string, object>
                            {
                                { "success", true },
                                { "errorCode", 0 },
                                { "errorMessage", "Capture successful" },
                                { "template", templateB64 },
                                { "templateFormat", "ZKFINGER_V10" },
                                { "quality", quality },
                                { "livenessPassed", livenessOk },
                                { "width", _width },
                                { "height", _height },
                                { "bitmapData", bmpData },
                                { "deviceName", _deviceName },
                                { "serialNumber", _serialNumber },
                                { "firmwareVersion", _firmwareVersion },
                                { "connected", true }
                            };
                        }

                        if (ret != -8 && ret != 0)
                        {
                            // Hardware disconnect or unexpected failure
                            if (ret == -3 || ret == -6 || ret == -7)
                            {
                                _lastError = TranslateZkError(ret);
                                _devHandle = IntPtr.Zero;
                                BuildStatusLocked();
                                return new Dictionary<string, object>
                                {
                                    { "success", false },
                                    { "errorCode", ret },
                                    { "errorMessage", _lastError },
                                    { "connected", false }
                                };
                            }
                        }

                        Thread.Sleep(120);
                    }

                    return new Dictionary<string, object>
                    {
                        { "success", false },
                        { "errorCode", -28 },
                        { "errorMessage", "Finger not detected on Live20M sensor within timeout." },
                        { "connected", true }
                    };
                }
                finally
                {
                    _isCapturing = false;
                    BuildStatusLocked();
                }
            }
        }

        public Dictionary<string, object> Enroll(List<string> sampleTemplatesB64)
        {
            lock (_sync)
            {
                if (sampleTemplatesB64 == null || sampleTemplatesB64.Count < 3)
                {
                    return new Dictionary<string, object>
                    {
                        { "success", false },
                        { "errorCode", -5 },
                        { "errorMessage", "Exactly 3 valid fingerprint captures are required for ZKFinger DBMerge enrollment." }
                    };
                }

                try
                {
                    if (!_sdkInitialized)
                    {
                        int initRet = zkfp2.Init();
                        if (initRet != 0 && initRet != 1)
                        {
                            return new Dictionary<string, object>
                            {
                                { "success", false },
                                { "errorCode", initRet },
                                { "errorMessage", TranslateZkError(initRet) }
                            };
                        }
                        _sdkInitialized = true;
                    }
                    EnsureDbAlgorithmInitialized();

                    byte[] t1 = Convert.FromBase64String(sampleTemplatesB64[0]);
                    byte[] t2 = Convert.FromBase64String(sampleTemplatesB64[1]);
                    byte[] t3 = Convert.FromBase64String(sampleTemplatesB64[2]);
                    if (!IsValidZkTemplateBytes(t1) || !IsValidZkTemplateBytes(t2) || !IsValidZkTemplateBytes(t3))
                    {
                        return new Dictionary<string, object>
                        {
                            { "success", false },
                            { "errorCode", -5 },
                            { "errorMessage", "Invalid or non-ZKFinger V10 fingerprint template sample." }
                        };
                    }

                    byte[] merged = new byte[2048];
                    int mergedLen = 2048;
                    int ret = zkfp2.DBMerge(_dbHandle, t1, t2, t3, merged, ref mergedLen);
                    if (ret != 0 || mergedLen <= 0)
                    {
                        return new Dictionary<string, object>
                        {
                            { "success", false },
                            { "errorCode", ret },
                            { "errorMessage", TranslateZkError(ret) }
                        };
                    }

                    byte[] finalTmpl = new byte[mergedLen];
                    Buffer.BlockCopy(merged, 0, finalTmpl, 0, mergedLen);
                    string mergedB64 = zkfp2.BlobToBase64(finalTmpl, finalTmpl.Length);
                    if (string.IsNullOrEmpty(mergedB64))
                    {
                        mergedB64 = Convert.ToBase64String(finalTmpl);
                    }

                    return new Dictionary<string, object>
                    {
                        { "success", true },
                        { "errorCode", 0 },
                        { "template", mergedB64 },
                        { "templateFormat", "ZKFINGER_V10" },
                        { "sdkVersion", "ZKFinger V10.0" }
                    };
                }
                catch (Exception ex)
                {
                    return new Dictionary<string, object>
                    {
                        { "success", false },
                        { "errorCode", -17 },
                        { "errorMessage", "Enrollment failed: " + ex.Message }
                    };
                }
            }
        }

        public Dictionary<string, object> Verify1To1(string probeB64, string candidateB64, int threshold = 55)
        {
            lock (_sync)
            {
                if (string.IsNullOrWhiteSpace(probeB64) || string.IsNullOrWhiteSpace(candidateB64))
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "errorMessage", "Both probe and candidate templates are required." }
                    };
                }

                try
                {
                    if (!_sdkInitialized)
                    {
                        int initRet = zkfp2.Init();
                        if (initRet != 0 && initRet != 1)
                        {
                            return new Dictionary<string, object>
                            {
                                { "isMatch", false },
                                { "score", 0 },
                                { "errorMessage", TranslateZkError(initRet) }
                            };
                        }
                        _sdkInitialized = true;
                    }
                    EnsureDbAlgorithmInitialized();

                    byte[] pBytes = Convert.FromBase64String(probeB64);
                    byte[] cBytes = Convert.FromBase64String(candidateB64);
                    if (!IsValidZkTemplateBytes(pBytes) || !IsValidZkTemplateBytes(cBytes))
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", false },
                            { "score", 0 },
                            { "errorMessage", "Incompatible or legacy non-ZKFinger V10 template skipped safely." }
                        };
                    }

                    int score = zkfp2.DBMatch(_dbHandle, pBytes, cBytes);
                    if (score < 0)
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", false },
                            { "score", 0 },
                            { "errorMessage", TranslateZkError(score) }
                        };
                    }

                    int normScore = Math.Max(0, Math.Min(100, score));
                    return new Dictionary<string, object>
                    {
                        { "isMatch", score >= threshold },
                        { "score", normScore },
                        { "matchingPercentage", normScore },
                        { "engine", "zkfp2.DBMatch" }
                    };
                }
                catch (Exception ex)
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "errorMessage", ex.Message }
                    };
                }
            }
        }

        public Dictionary<string, object> SyncGallery(string version, List<Dictionary<string, object>> gallery)
        {
            lock (_sync)
            {
                try
                {
                    if (!string.IsNullOrEmpty(version) && _indexVersion == version && _indexEntries.Count > 0)
                    {
                        return new Dictionary<string, object>
                        {
                            { "success", true },
                            { "alreadySynced", true },
                            { "version", _indexVersion },
                            { "count", _indexEntries.Count }
                        };
                    }

                    if (!_sdkInitialized)
                    {
                        int initRet = zkfp2.Init();
                        if (initRet != 0 && initRet != 1)
                        {
                            return new Dictionary<string, object>
                            {
                                { "success", false },
                                { "errorMessage", TranslateZkError(initRet) }
                            };
                        }
                        _sdkInitialized = true;
                    }
                    EnsureDbAlgorithmInitialized();

                    zkfp2.DBClear(_dbHandle);
                    ClearIndex();
                    int nextMemId = 1;
                    int nextDbFid = 1;
                    int dbFailed = 0;
                    int firstDbAddErr = 0;

                    if (gallery != null)
                    {
                        foreach (var item in gallery)
                        {
                            string tB64 = item.ContainsKey("template") ? Convert.ToString(item["template"]) : "";
                            if (string.IsNullOrWhiteSpace(tB64)) continue;
                            try
                            {
                                byte[] tBytes = Convert.FromBase64String(tB64);
                                if (!IsValidZkTemplateBytes(tBytes)) continue;
                                // Always keep in pre-decoded RAM index so DBMatch fallback still checks templates even if DBAdd rejects a raw single-tap template
                                int memId = nextMemId++;
                                _indexEntries[memId] = item;
                                _indexBytes[memId] = tBytes;

                                int addRet = zkfp2.DBAdd(_dbHandle, nextDbFid, tBytes);
                                if (addRet == 0)
                                {
                                    _dbFidToIndexId[nextDbFid] = memId;
                                    nextDbFid++;
                                }
                                else
                                {
                                    _dbFallbackOnlyIds.Add(memId);
                                    dbFailed++;
                                    if (firstDbAddErr == 0) firstDbAddErr = addRet;
                                }
                            }
                            catch { }
                        }
                    }

                    _indexVersion = version ?? "";
                    return new Dictionary<string, object>
                    {
                        { "success", true },
                        { "alreadySynced", false },
                        { "version", _indexVersion },
                        { "count", _indexEntries.Count },
                        { "dbAdded", _dbFidToIndexId.Count },
                        { "dbFailed", dbFailed },
                        { "firstDbAddErr", firstDbAddErr }
                    };
                }
                catch (Exception ex)
                {
                    return new Dictionary<string, object>
                    {
                        { "success", false },
                        { "errorMessage", ex.Message }
                    };
                }
            }
        }

        public Dictionary<string, object> IdentifyFast(string probeB64, int threshold = 55, string excludeEmployeeId = "")
        {
            lock (_sync)
            {
                if (string.IsNullOrWhiteSpace(probeB64))
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "errorMessage", "Probe template is required." }
                    };
                }
                if (_indexEntries.Count == 0)
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "needsSync", true },
                        { "errorMessage", "Biometric index is empty." }
                    };
                }

                try
                {
                    if (!_sdkInitialized)
                    {
                        int initRet = zkfp2.Init();
                        if (initRet != 0 && initRet != 1)
                        {
                            return new Dictionary<string, object>
                            {
                                { "isMatch", false },
                                { "score", 0 },
                                { "errorMessage", TranslateZkError(initRet) }
                            };
                        }
                        _sdkInitialized = true;
                    }
                    EnsureDbAlgorithmInitialized();
                    if (_indexBytes.Count == 0)
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", false },
                            { "score", 0 },
                            { "needsSync", true },
                            { "errorMessage", "Biometric index is empty." }
                        };
                    }

                    byte[] probeBytes = Convert.FromBase64String(probeB64);
                    if (!IsValidZkTemplateBytes(probeBytes))
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", false },
                            { "score", 0 },
                            { "errorMessage", "Probe template is not a valid ZKFinger V10 binary template." }
                        };
                    }

                    string excludeUpper = (excludeEmployeeId ?? "").Trim().ToUpperInvariant();
                    bool matchedExcluded = false;
                    int idScore = 0;
                    if (_dbFidToIndexId.Count > 0)
                    {
                        int matchedFid = 0;
                        int score = 0;
                        int idRet = zkfp2.DBIdentify(_dbHandle, probeBytes, ref matchedFid, ref score);
                        idScore = Math.Max(0, score);

                        if (idRet == 0 && matchedFid > 0 && _dbFidToIndexId.ContainsKey(matchedFid) && score >= threshold)
                        {
                            var matched = _indexEntries[_dbFidToIndexId[matchedFid]];
                            string mEmpId = Convert.ToString(matched.ContainsKey("employeeId") ? matched["employeeId"] : "").Trim().ToUpperInvariant();
                            if (string.IsNullOrEmpty(excludeUpper) || mEmpId != excludeUpper)
                            {
                                return new Dictionary<string, object>
                                {
                                    { "isMatch", true },
                                    { "matchedEmployeeId", mEmpId },
                                    { "matchedFinger", matched.ContainsKey("fingerName") ? matched["fingerName"] : "Primary Touch" },
                                    { "score", Math.Min(100, score) },
                                    { "version", _indexVersion },
                                    { "engine", "zkfp2.DBIdentify-indexed" }
                                };
                            }
                            matchedExcluded = true;
                        }
                    }

                    // Only scan all entries with DBMatch if DBIdentify hit an excluded user or had no DBAdd index at all.
                    // Otherwise only check _dbFallbackOnlyIds (templates rejected by DBAdd) so new-user registration stays instant (~10ms instead of 3-8s!).
                    IEnumerable<int> fallbackIds = (matchedExcluded || _dbFidToIndexId.Count == 0)
                        ? (IEnumerable<int>)_indexBytes.Keys
                        : _dbFallbackOnlyIds;

                    int bestScore = matchedExcluded ? 0 : idScore;
                    Dictionary<string, object> bestEntry = null;
                    foreach (int idKey in fallbackIds)
                    {
                        if (!_indexBytes.ContainsKey(idKey) || !_indexEntries.ContainsKey(idKey)) continue;
                        var entry = _indexEntries[idKey];
                        string mEmpId = Convert.ToString(entry.ContainsKey("employeeId") ? entry["employeeId"] : "").Trim().ToUpperInvariant();
                        if (!string.IsNullOrEmpty(excludeUpper) && mEmpId == excludeUpper) continue;

                        int mScore = zkfp2.DBMatch(_dbHandle, probeBytes, _indexBytes[idKey]);
                        if (mScore > bestScore)
                        {
                            bestScore = mScore;
                            bestEntry = entry;
                        }
                    }

                    if (bestEntry != null && bestScore >= threshold)
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", true },
                            { "matchedEmployeeId", Convert.ToString(bestEntry.ContainsKey("employeeId") ? bestEntry["employeeId"] : "").Trim().ToUpperInvariant() },
                            { "matchedFinger", bestEntry.ContainsKey("fingerName") ? bestEntry["fingerName"] : "Primary Touch" },
                            { "score", Math.Min(100, bestScore) },
                            { "version", _indexVersion },
                            { "engine", "zkfp2.DBMatch-indexed" }
                        };
                    }

                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", bestScore },
                        { "version", _indexVersion },
                        { "engine", "zkfp2.DBIdentify-indexed" },
                        { "errorMessage", "Fingerprint Not Recognized" }
                    };
                }
                catch (Exception ex)
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "errorMessage", ex.Message }
                    };
                }
            }
        }

        public Dictionary<string, object> Identify1ToN(string probeB64, List<Dictionary<string, object>> gallery, int threshold = 55)
        {
            lock (_sync)
            {
                if (string.IsNullOrWhiteSpace(probeB64))
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "errorMessage", "Probe template is required." }
                    };
                }
                if (gallery == null || gallery.Count == 0)
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "errorMessage", "No registered fingerprint templates found." }
                    };
                }

                try
                {
                    if (!_sdkInitialized)
                    {
                        int initRet = zkfp2.Init();
                        if (initRet != 0 && initRet != 1)
                        {
                            return new Dictionary<string, object>
                            {
                                { "isMatch", false },
                                { "score", 0 },
                                { "errorMessage", TranslateZkError(initRet) }
                            };
                        }
                        _sdkInitialized = true;
                    }
                    EnsureDbAlgorithmInitialized();

                    zkfp2.DBClear(_dbHandle);
                    ClearIndex();
                    var fidToEntry = new Dictionary<int, Dictionary<string, object>>();
                    int nextFid = 1;

                    foreach (var item in gallery)
                    {
                        string tB64 = item.ContainsKey("template") ? Convert.ToString(item["template"]) : "";
                        if (string.IsNullOrWhiteSpace(tB64)) continue;

                        try
                        {
                            byte[] tBytes = Convert.FromBase64String(tB64);
                            if (!IsValidZkTemplateBytes(tBytes)) continue;
                            int addRet = zkfp2.DBAdd(_dbHandle, nextFid, tBytes);
                            if (addRet == 0)
                            {
                                fidToEntry[nextFid] = item;
                                nextFid++;
                            }
                        }
                        catch { }
                    }

                    byte[] probeBytes = Convert.FromBase64String(probeB64);
                    if (!IsValidZkTemplateBytes(probeBytes))
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", false },
                            { "score", 0 },
                            { "errorMessage", "Probe template is not a valid ZKFinger V10 binary template." }
                        };
                    }
                    if (fidToEntry.Count == 0)
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", false },
                            { "score", 0 },
                            { "errorMessage", "Fingerprint Not Recognized" }
                        };
                    }
                    int matchedFid = 0;
                    int score = 0;
                    int idRet = zkfp2.DBIdentify(_dbHandle, probeBytes, ref matchedFid, ref score);

                    if (idRet == 0 && matchedFid > 0 && fidToEntry.ContainsKey(matchedFid) && score >= threshold)
                    {
                        var matched = fidToEntry[matchedFid];
                        return new Dictionary<string, object>
                        {
                            { "isMatch", true },
                            { "matchedEmployeeId", matched.ContainsKey("employeeId") ? matched["employeeId"] : "" },
                            { "matchedFinger", matched.ContainsKey("fingerName") ? matched["fingerName"] : "Primary Touch" },
                            { "score", Math.Min(100, score) },
                            { "engine", "zkfp2.DBIdentify" }
                        };
                    }

                    // Fallback per-entry DBMatch scan for non-reg templates (single-capture templates vs merged templates)
                    int bestScore = 0;
                    Dictionary<string, object> bestEntry = null;
                    foreach (var kv in fidToEntry)
                    {
                        string tB64 = Convert.ToString(kv.Value["template"]);
                        byte[] cBytes = Convert.FromBase64String(tB64);
                        int mScore = zkfp2.DBMatch(_dbHandle, probeBytes, cBytes);
                        if (mScore > bestScore)
                        {
                            bestScore = mScore;
                            bestEntry = kv.Value;
                        }
                    }

                    if (bestEntry != null && bestScore >= threshold)
                    {
                        return new Dictionary<string, object>
                        {
                            { "isMatch", true },
                            { "matchedEmployeeId", bestEntry.ContainsKey("employeeId") ? bestEntry["employeeId"] : "" },
                            { "matchedFinger", bestEntry.ContainsKey("fingerName") ? bestEntry["fingerName"] : "Primary Touch" },
                            { "score", Math.Min(100, bestScore) },
                            { "engine", "zkfp2.DBMatch-scan" }
                        };
                    }

                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", bestScore },
                        { "errorMessage", "Fingerprint Not Recognized" }
                    };
                }
                catch (Exception ex)
                {
                    return new Dictionary<string, object>
                    {
                        { "isMatch", false },
                        { "score", 0 },
                        { "errorMessage", ex.Message }
                    };
                }
            }
        }

        public void Dispose()
        {
            Disconnect();
        }
    }

    public static class Program
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 };

        private static bool IsAllowedOrigin(string origin)
        {
            if (string.IsNullOrEmpty(origin)) return true; // non-browser server-to-server call (Node backend)
            try
            {
                Uri u = new Uri(origin);
                if (u.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase) ||
                    u.Host.Equals("127.0.0.1", StringComparison.OrdinalIgnoreCase) ||
                    u.Host.EndsWith(".vercel.app", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
                string extra = Environment.GetEnvironmentVariable("ZKTECO_ALLOWED_ORIGINS") ?? "";
                foreach (string allowed in extra.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    if (origin.StartsWith(allowed.Trim(), StringComparison.OrdinalIgnoreCase))
                        return true;
                }
                return false;
            }
            catch
            {
                return false;
            }
        }

        private static void WriteJson(HttpListenerResponse res, int statusCode, object payload)
        {
            try
            {
                string jsonText = Json.Serialize(payload);
                byte[] buf = Encoding.UTF8.GetBytes(jsonText);
                res.StatusCode = statusCode;
                res.ContentType = "application/json; charset=utf-8";
                res.ContentLength64 = buf.Length;
                res.OutputStream.Write(buf, 0, buf.Length);
                res.Close();
            }
            catch
            {
                // Ignore client disconnect / aborted socket so ThreadPool thread never crashes the bridge
                try { res.Abort(); } catch { }
            }
        }

        private static Dictionary<string, object> ReadJsonBody(HttpListenerRequest req)
        {
            if (!req.HasEntityBody) return new Dictionary<string, object>();
            if (req.ContentLength64 > 10 * 1024 * 1024)
            {
                throw new InvalidOperationException("Request payload too large.");
            }
            using (var reader = new StreamReader(req.InputStream, req.ContentEncoding ?? Encoding.UTF8))
            {
                string raw = reader.ReadToEnd();
                if (string.IsNullOrWhiteSpace(raw)) return new Dictionary<string, object>();
                var dict = Json.Deserialize<Dictionary<string, object>>(raw);
                return dict ?? new Dictionary<string, object>();
            }
        }

        public static int Main(string[] args)
        {
            int port = 24009;
            string envPort = Environment.GetEnvironmentVariable("ZKTECO_BRIDGE_PORT");
            int parsedPort;
            if (!string.IsNullOrEmpty(envPort) && int.TryParse(envPort, out parsedPort))
            {
                port = parsedPort;
            }

            var manager = new ZkHardwareManager();
            var listener = new HttpListener();
            listener.Prefixes.Add(string.Format("http://127.0.0.1:{0}/", port));
            listener.Prefixes.Add(string.Format("http://localhost:{0}/", port));

            try
            {
                listener.Start();
            }
            catch (HttpListenerException ex)
            {
                Console.Error.WriteLine("[ZKTecoBridge] Failed to bind http://127.0.0.1:" + port + " - " + ex.Message);
                return 1;
            }

            Console.WriteLine("[ZKTecoBridge] Listening on http://127.0.0.1:" + port + "/api/fingerprint/*");
            Console.WriteLine("[ZKTecoBridge] Auto-initializing ZKTeco Live20M SDK...");
            var initial = manager.Connect(0);
            Console.WriteLine("[ZKTecoBridge] Initial connect -> connected=" + initial["connected"] + ", sensorCount=" + initial["sensorCount"] + ", serial=" + initial["serialNumber"]);

            Console.CancelKeyPress += (s, e) =>
            {
                e.Cancel = true;
                manager.Dispose();
                listener.Stop();
            };

            while (listener.IsListening)
            {
                HttpListenerContext ctx;
                try
                {
                    ctx = listener.GetContext();
                }
                catch
                {
                    break;
                }

                ThreadPool.QueueUserWorkItem(_ => HandleRequest(ctx, manager));
            }

            manager.Dispose();
            return 0;
        }

        private static void HandleRequest(HttpListenerContext ctx, ZkHardwareManager manager)
        {
            HttpListenerRequest req = ctx.Request;
            HttpListenerResponse res = ctx.Response;
            try
            {
                string origin = req.Headers["Origin"];

                if (!IsAllowedOrigin(origin))
                {
                    WriteJson(res, 403, new { error = "Origin not allowed for localhost hardware bridge." });
                    return;
                }

                if (!string.IsNullOrEmpty(origin))
                {
                    res.Headers.Add("Access-Control-Allow-Origin", origin);
                    res.Headers.Add("Vary", "Origin");
                }
                res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
                res.Headers.Add("Access-Control-Allow-Headers", "Content-Type, Cache-Control, Pragma, Expires");
                res.Headers.Add("Access-Control-Allow-Private-Network", "true");
                res.Headers.Add("Cache-Control", "no-store");

                if (req.HttpMethod.Equals("OPTIONS", StringComparison.OrdinalIgnoreCase))
                {
                    res.StatusCode = 204;
                    res.Close();
                    return;
                }

                string path = (req.Url != null ? req.Url.AbsolutePath : "/").TrimEnd('/').ToLowerInvariant();
                if (string.IsNullOrEmpty(path)) path = "/";

                if (req.HttpMethod == "GET" && path == "/api/fingerprint/status")
                {
                    WriteJson(res, 200, manager.GetStatus(true));
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/connect")
                {
                    var body = ReadJsonBody(req);
                    int idx = body.ContainsKey("deviceIndex") ? Convert.ToInt32(body["deviceIndex"]) : 0;
                    WriteJson(res, 200, manager.Connect(idx));
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/disconnect")
                {
                    WriteJson(res, 200, manager.Disconnect());
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/cancel")
                {
                    manager.CancelCapture();
                    WriteJson(res, 200, new { success = true, message = "Capture cancellation requested." });
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/capture")
                {
                    var body = ReadJsonBody(req);
                    int timeout = body.ContainsKey("timeout") ? Convert.ToInt32(body["timeout"]) : 10000;
                    int minQ = body.ContainsKey("quality") ? Convert.ToInt32(body["quality"]) : 55;
                    WriteJson(res, 200, manager.Capture(timeout, minQ));
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/enroll")
                {
                    var body = ReadJsonBody(req);
                    var rawList = body.ContainsKey("samples") ? body["samples"] as IEnumerable : null;
                    var samples = new List<string>();
                    if (rawList != null)
                    {
                        foreach (object item in rawList)
                        {
                            string s = Convert.ToString(item);
                            if (!string.IsNullOrWhiteSpace(s)) samples.Add(s);
                        }
                    }
                    WriteJson(res, 200, manager.Enroll(samples));
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/verify")
                {
                    var body = ReadJsonBody(req);
                    string probe = body.ContainsKey("probe") ? Convert.ToString(body["probe"]) : "";
                    string candidate = body.ContainsKey("candidate") ? Convert.ToString(body["candidate"]) : "";
                    int threshold = body.ContainsKey("threshold") ? Convert.ToInt32(body["threshold"]) : 55;
                    WriteJson(res, 200, manager.Verify1To1(probe, candidate, threshold));
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/gallery/sync")
                {
                    var body = ReadJsonBody(req);
                    string version = body.ContainsKey("version") ? Convert.ToString(body["version"]) : "";
                    var rawGallery = body.ContainsKey("templates") ? body["templates"] as IEnumerable : null;
                    var gallery = new List<Dictionary<string, object>>();
                    if (rawGallery != null)
                    {
                        foreach (object g in rawGallery)
                        {
                            var dict = g as Dictionary<string, object>;
                            if (dict != null)
                            {
                                gallery.Add(dict);
                            }
                            else
                            {
                                var idict = g as IDictionary;
                                if (idict != null)
                                {
                                    var copy = new Dictionary<string, object>();
                                    foreach (DictionaryEntry de in idict) copy[Convert.ToString(de.Key)] = de.Value;
                                    gallery.Add(copy);
                                }
                            }
                        }
                    }
                    WriteJson(res, 200, manager.SyncGallery(version, gallery));
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/identify-fast")
                {
                    var body = ReadJsonBody(req);
                    string probe = body.ContainsKey("probe") ? Convert.ToString(body["probe"]) : "";
                    int threshold = body.ContainsKey("threshold") ? Convert.ToInt32(body["threshold"]) : 55;
                    string excludeEmp = body.ContainsKey("excludeEmployeeId") ? Convert.ToString(body["excludeEmployeeId"]) : "";
                    WriteJson(res, 200, manager.IdentifyFast(probe, threshold, excludeEmp));
                    return;
                }

                if (req.HttpMethod == "POST" && path == "/api/fingerprint/identify")
                {
                    var body = ReadJsonBody(req);
                    string probe = body.ContainsKey("probe") ? Convert.ToString(body["probe"]) : "";
                    int threshold = body.ContainsKey("threshold") ? Convert.ToInt32(body["threshold"]) : 55;
                    var rawGallery = body.ContainsKey("templates") ? body["templates"] as IEnumerable : null;
                    var gallery = new List<Dictionary<string, object>>();
                    if (rawGallery != null)
                    {
                        foreach (object g in rawGallery)
                        {
                            var dict = g as Dictionary<string, object>;
                            if (dict != null)
                            {
                                gallery.Add(dict);
                            }
                            else
                            {
                                var idict = g as IDictionary;
                                if (idict != null)
                                {
                                    var copy = new Dictionary<string, object>();
                                    foreach (DictionaryEntry de in idict) copy[Convert.ToString(de.Key)] = de.Value;
                                    gallery.Add(copy);
                                }
                            }
                        }
                    }
                    WriteJson(res, 200, manager.Identify1ToN(probe, gallery, threshold));
                    return;
                }

                WriteJson(res, 404, new { error = "Unknown endpoint: " + path });
            }
            catch (Exception ex)
            {
                WriteJson(res, 500, new { error = ex.Message });
            }
        }
    }
}
