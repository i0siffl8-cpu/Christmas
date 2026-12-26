using System;
using System.IO;

class SoundGenerator
{
    const int SampleRate = 44100;
    static Random Rng = new Random(20261225);

    static double MidiToFreq(double midi)
    {
        return 440.0 * Math.Pow(2.0, (midi - 69.0) / 12.0);
    }

    static void Main(string[] args)
    {
        string outDir = args.Length > 0 ? args[0] : "sounds";
        Directory.CreateDirectory(outDir);

        GenerateIntro(Path.Combine(outDir, "intro.wav"));
        GenerateSelect(Path.Combine(outDir, "select.wav"));
        GenerateTick(Path.Combine(outDir, "tick.wav"));
        GenerateTimeout(Path.Combine(outDir, "timeout.wav"));
        GenerateCorrect(Path.Combine(outDir, "correct.wav"));
        GenerateWrong(Path.Combine(outDir, "wrong.wav"));
        GenerateAnswerReveal(Path.Combine(outDir, "answer_reveal.wav"));
        GenerateRound(Path.Combine(outDir, "round.wav"));
        GenerateBell(Path.Combine(outDir, "bell.wav"));
        GenerateApplause(Path.Combine(outDir, "applause.wav"));
        GenerateFinale(Path.Combine(outDir, "finale.wav"));
        GenerateBgm(Path.Combine(outDir, "bgm.wav"));

        Console.WriteLine("All Christmas sounds generated successfully!");
    }

    class StereoBuffer
    {
        public double[] L;
        public double[] R;
        public int Length;

        public StereoBuffer(double seconds)
        {
            Length = (int)(seconds * SampleRate);
            L = new double[Length];
            R = new double[Length];
        }

        public void AddCelesta(double startSec, double midi, double durSec, double vol, double pan = 0.0)
        {
            int s0 = (int)(startSec * SampleRate);
            int n = (int)(durSec * SampleRate);
            double f = MidiToFreq(midi);
            double lGain = Math.Sqrt(0.5 * (1.0 - pan)) * vol;
            double rGain = Math.Sqrt(0.5 * (1.0 + pan)) * vol;

            for (int i = 0; i < n && s0 + i < Length; i++)
            {
                if (s0 + i < 0) continue;
                double t = (double)i / SampleRate;
                double attack = t < 0.008 ? (t / 0.008) : 1.0;
                double env = attack * Math.Exp(-t * (2.6 / Math.Max(0.4, durSec * 0.55)));
                double envHi = attack * Math.Exp(-t * 14.0);

                double sig = Math.Sin(2 * Math.PI * f * t) * 0.65
                           + Math.Sin(2 * Math.PI * f * 2.0 * t) * 0.22 * Math.Exp(-t * 4.5)
                           + Math.Sin(2 * Math.PI * f * 3.0 * t) * 0.09 * Math.Exp(-t * 7.0)
                           + Math.Sin(2 * Math.PI * f * 4.0 * t) * 0.05 * envHi
                           + Math.Sin(2 * Math.PI * f * 2.756 * t) * 0.08 * envHi;

                double v = sig * env;
                L[s0 + i] += v * lGain;
                R[s0 + i] += v * rGain;
            }
        }

        public void AddHarp(double startSec, double midi, double durSec, double vol, double pan = 0.0)
        {
            int s0 = (int)(startSec * SampleRate);
            int n = (int)(durSec * SampleRate);
            double f = MidiToFreq(midi);
            double lGain = Math.Sqrt(0.5 * (1.0 - pan)) * vol;
            double rGain = Math.Sqrt(0.5 * (1.0 + pan)) * vol;

            for (int i = 0; i < n && s0 + i < Length; i++)
            {
                if (s0 + i < 0) continue;
                double t = (double)i / SampleRate;
                double attack = t < 0.012 ? (t / 0.012) : 1.0;
                double env = attack * Math.Exp(-t * 2.1);

                double sig = Math.Sin(2 * Math.PI * f * t) * 0.68
                           + Math.Sin(2 * Math.PI * f * 2.0 * t) * 0.24 * Math.Exp(-t * 3.2)
                           + Math.Sin(2 * Math.PI * f * 3.0 * t) * 0.10 * Math.Exp(-t * 5.5)
                           + Math.Sin(2 * Math.PI * f * 4.0 * t) * 0.04 * Math.Exp(-t * 8.5);

                double v = sig * env;
                L[s0 + i] += v * lGain;
                R[s0 + i] += v * rGain;
            }
        }

        public void AddWarmPad(double startSec, double midi, double durSec, double vol, double pan = 0.0)
        {
            int s0 = (int)(startSec * SampleRate);
            int n = (int)(durSec * SampleRate);
            double f = MidiToFreq(midi);
            double lGain = Math.Sqrt(0.5 * (1.0 - pan)) * vol;
            double rGain = Math.Sqrt(0.5 * (1.0 + pan)) * vol;

            double attackT = Math.Min(0.45, durSec * 0.3);
            double releaseT = Math.Min(0.65, durSec * 0.35);

            for (int i = 0; i < n && s0 + i < Length; i++)
            {
                if (s0 + i < 0) continue;
                double t = (double)i / SampleRate;
                double env = 1.0;
                if (t < attackT) env = 0.5 - 0.5 * Math.Cos(Math.PI * t / attackT);
                else if (t > durSec - releaseT) env = 0.5 - 0.5 * Math.Cos(Math.PI * (durSec - t) / releaseT);

                // Warm chorus detune
                double sigL = Math.Sin(2 * Math.PI * f * t) * 0.50
                            + Math.Sin(2 * Math.PI * (f * 1.003) * t + 0.5) * 0.25
                            + Math.Sin(2 * Math.PI * (f * 2.0) * t) * 0.14
                            + Math.Sin(2 * Math.PI * (f * 3.0) * t) * 0.04;

                double sigR = Math.Sin(2 * Math.PI * f * t) * 0.50
                            + Math.Sin(2 * Math.PI * (f * 0.997) * t + 1.1) * 0.25
                            + Math.Sin(2 * Math.PI * (f * 2.0) * t) * 0.14
                            + Math.Sin(2 * Math.PI * (f * 3.0) * t) * 0.04;

                L[s0 + i] += sigL * env * lGain;
                R[s0 + i] += sigR * env * rGain;
            }
        }

        public void AddChurchBell(double startSec, double midi, double durSec, double vol, double pan = 0.0)
        {
            int s0 = (int)(startSec * SampleRate);
            int n = (int)(durSec * SampleRate);
            double f = MidiToFreq(midi);
            double lGain = Math.Sqrt(0.5 * (1.0 - pan)) * vol;
            double rGain = Math.Sqrt(0.5 * (1.0 + pan)) * vol;

            double[] ratios = { 0.5, 1.0, 1.2, 1.5, 2.0, 2.51, 3.0 };
            double[] amps   = { 0.35, 0.60, 0.22, 0.18, 0.25, 0.10, 0.08 };
            double[] decays = { 1.1, 1.5, 2.2, 2.5, 3.2, 4.5, 5.5 };

            for (int i = 0; i < n && s0 + i < Length; i++)
            {
                if (s0 + i < 0) continue;
                double t = (double)i / SampleRate;
                double attack = t < 0.006 ? (t / 0.006) : 1.0;
                double sig = 0;
                for (int k = 0; k < ratios.Length; k++)
                {
                    sig += amps[k] * Math.Sin(2 * Math.PI * f * ratios[k] * t) * Math.Exp(-t * decays[k]);
                }
                double v = sig * attack;
                L[s0 + i] += v * lGain;
                R[s0 + i] += v * rGain;
            }
        }

        public void AddSleighBells(double startSec, double durSec, double vol)
        {
            int s0 = (int)(startSec * SampleRate);
            int n = (int)(durSec * SampleRate);
            double[] freqs = { 4186.0, 4698.6, 5274.0, 5919.9, 6644.9, 7458.6, 8372.0 };
            for (int i = 0; i < n && s0 + i < Length; i++)
            {
                if (s0 + i < 0) continue;
                double t = (double)i / SampleRate;
                double env = Math.Sin(Math.PI * Math.Min(1.0, t / Math.Max(0.05, durSec)));
                double shimmer = 0.65 + 0.35 * Math.Sin(2 * Math.PI * 14.0 * t);
                double sig = 0;
                for (int k = 0; k < freqs.Length; k++)
                {
                    sig += Math.Sin(2 * Math.PI * freqs[k] * t + k * 1.7) * (0.14 - k * 0.01);
                }
                double noise = (Rng.NextDouble() * 2.0 - 1.0) * 0.18;
                double v = (sig + noise) * env * shimmer * vol;
                L[s0 + i] += v * 0.85;
                R[s0 + i] += v * 1.0;
            }
        }

        public void ApplyReverb(double wet = 0.28)
        {
            int[] delaysL = { 1327, 1879, 2503, 3313 };
            int[] delaysR = { 1423, 1987, 2617, 3449 };
            double[] gains = { 0.45, 0.36, 0.28, 0.21 };

            double[] outL = new double[Length];
            double[] outR = new double[Length];
            Array.Copy(L, outL, Length);
            Array.Copy(R, outR, Length);

            for (int k = 0; k < delaysL.Length; k++)
            {
                int dL = delaysL[k];
                int dR = delaysR[k];
                double g = gains[k] * wet;
                for (int i = dL; i < Length; i++) outL[i] += L[i - dL] * g + R[i - dL] * g * 0.35;
                for (int i = dR; i < Length; i++) outR[i] += R[i - dR] * g + L[i - dR] * g * 0.35;
            }

            L = outL;
            R = outR;
        }

        public void NormalizeAndSave(string path, double targetPeak = 0.88)
        {
            double maxVal = 0.0001;
            for (int i = 0; i < Length; i++)
            {
                double a = Math.Abs(L[i]);
                double b = Math.Abs(R[i]);
                if (a > maxVal) maxVal = a;
                if (b > maxVal) maxVal = b;
            }
            double scale = targetPeak / maxVal;

            using (var fs = new FileStream(path, FileMode.Create))
            using (var bw = new BinaryWriter(fs))
            {
                int dataSize = Length * 4; // 2 channels * 2 bytes
                bw.Write(System.Text.Encoding.ASCII.GetBytes("RIFF"));
                bw.Write(36 + dataSize);
                bw.Write(System.Text.Encoding.ASCII.GetBytes("WAVE"));
                bw.Write(System.Text.Encoding.ASCII.GetBytes("fmt "));
                bw.Write(16);
                bw.Write((short)1); // PCM
                bw.Write((short)2); // Stereo
                bw.Write(SampleRate);
                bw.Write(SampleRate * 4);
                bw.Write((short)4);
                bw.Write((short)16);
                bw.Write(System.Text.Encoding.ASCII.GetBytes("data"));
                bw.Write(dataSize);

                for (int i = 0; i < Length; i++)
                {
                    double sl = Math.Tanh(L[i] * scale);
                    double sr = Math.Tanh(R[i] * scale);
                    short il = (short)Math.Max(-32767, Math.Min(32767, (int)(sl * 32767)));
                    short ir = (short)Math.Max(-32767, Math.Min(32767, (int)(sr * 32767)));
                    bw.Write(il);
                    bw.Write(ir);
                }
            }
        }
    }

    static void GenerateIntro(string path)
    {
        var b = new StereoBuffer(4.6);
        // Warm C major9 pad
        b.AddWarmPad(0.0, 48, 4.4, 0.25, -0.2);
        b.AddWarmPad(0.0, 55, 4.4, 0.22, 0.2);
        b.AddWarmPad(0.1, 60, 4.2, 0.20, 0.0);
        b.AddWarmPad(0.2, 64, 4.0, 0.18, -0.1);

        // Harp rising arpeggio
        int[] arp = { 48, 55, 60, 64, 67, 72, 76, 79, 84 };
        for (int i = 0; i < arp.Length; i++)
        {
            b.AddHarp(0.12 + i * 0.11, arp[i], 2.2, 0.34, (i - 4) * 0.15);
        }

        // Celesta festive Christmas motif
        b.AddCelesta(1.15, 79, 1.4, 0.48, -0.15); // G5
        b.AddCelesta(1.45, 81, 0.9, 0.45, 0.0);   // A5
        b.AddCelesta(1.70, 79, 1.2, 0.48, 0.15);  // G5
        b.AddCelesta(2.05, 76, 2.0, 0.52, 0.0);   // E5
        b.AddCelesta(2.45, 84, 2.0, 0.55, 0.1);   // C6
        b.AddChurchBell(2.05, 60, 2.4, 0.28, 0.0);
        b.AddSleighBells(1.1, 0.45, 0.14);
        b.AddSleighBells(2.4, 0.55, 0.16);

        b.ApplyReverb(0.35);
        b.NormalizeAndSave(path, 0.85);
    }

    static void GenerateSelect(string path)
    {
        var b = new StereoBuffer(1.3);
        b.AddCelesta(0.00, 72, 0.9, 0.50, -0.25);
        b.AddCelesta(0.07, 76, 0.9, 0.52, -0.05);
        b.AddCelesta(0.14, 79, 1.0, 0.55, 0.15);
        b.AddCelesta(0.22, 84, 1.0, 0.60, 0.30);
        b.AddSleighBells(0.18, 0.25, 0.10);
        b.ApplyReverb(0.30);
        b.NormalizeAndSave(path, 0.80);
    }

    static void GenerateTick(string path)
    {
        var b = new StereoBuffer(0.38);
        b.AddCelesta(0.0, 88, 0.35, 0.45, 0.0);
        b.ApplyReverb(0.15);
        b.NormalizeAndSave(path, 0.55);
    }

    static void GenerateTimeout(string path)
    {
        var b = new StereoBuffer(2.8);
        b.AddChurchBell(0.0, 62, 1.6, 0.50, -0.15); // D4
        b.AddChurchBell(0.55, 55, 2.2, 0.62, 0.15); // G3
        b.AddWarmPad(0.5, 55, 2.1, 0.20, 0.0);
        b.ApplyReverb(0.35);
        b.NormalizeAndSave(path, 0.85);
    }

    static void GenerateCorrect(string path)
    {
        var b = new StereoBuffer(2.3);
        // Joyful Christmas chord + sleigh bells
        int[] notes = { 60, 64, 67, 72, 76, 79, 84 };
        for (int i = 0; i < notes.Length; i++)
        {
            b.AddHarp(i * 0.055, notes[i], 1.6, 0.35, (i - 3) * 0.18);
        }
        b.AddCelesta(0.15, 76, 1.2, 0.48, -0.2);
        b.AddCelesta(0.30, 79, 1.2, 0.52, 0.0);
        b.AddCelesta(0.45, 84, 1.7, 0.65, 0.2);
        b.AddChurchBell(0.45, 72, 1.6, 0.24, 0.0);
        b.AddSleighBells(0.25, 0.55, 0.16);
        b.ApplyReverb(0.32);
        b.NormalizeAndSave(path, 0.88);
    }

    static void GenerateWrong(string path)
    {
        var b = new StereoBuffer(1.6);
        // Gentle sympathetic descending minor cadence (warm, never harsh)
        b.AddHarp(0.00, 64, 1.0, 0.45, -0.15); // E4
        b.AddHarp(0.18, 63, 1.0, 0.42, 0.0);   // Eb4
        b.AddHarp(0.38, 60, 1.1, 0.48, 0.15);  // C4
        b.AddWarmPad(0.35, 57, 1.1, 0.25, 0.0); // A3
        b.ApplyReverb(0.28);
        b.NormalizeAndSave(path, 0.78);
    }

    static void GenerateAnswerReveal(string path)
    {
        var b = new StereoBuffer(2.1);
        // Magical golden harp glissando
        int[] scale = { 60, 62, 64, 67, 69, 72, 74, 76, 79, 81, 84 };
        for (int i = 0; i < scale.Length; i++)
        {
            b.AddHarp(i * 0.048, scale[i], 1.3, 0.30, -0.5 + i * 0.1);
            if (i >= 5) b.AddCelesta(i * 0.048 + 0.02, scale[i], 1.2, 0.28, -0.4 + i * 0.08);
        }
        b.AddSleighBells(0.42, 0.40, 0.12);
        b.ApplyReverb(0.36);
        b.NormalizeAndSave(path, 0.84);
    }

    static void GenerateRound(string path)
    {
        var b = new StereoBuffer(3.4);
        // Festive fanfare (Hark! The Herald Angels Sing opening phrase)
        // G4 C5 C5 B4 C5 E5 E5 D5
        double[] times = { 0.05, 0.35, 0.65, 1.05, 1.30, 1.60, 1.95, 2.25 };
        int[] midi     = { 67,   72,   72,   71,   72,   76,   76,   74 };
        for (int i = 0; i < times.Length; i++)
        {
            b.AddCelesta(times[i], midi[i] + 12, 1.1, 0.42, (i % 2 == 0) ? -0.2 : 0.2);
            b.AddChurchBell(times[i], midi[i], 1.2, 0.30, 0.0);
        }
        b.AddWarmPad(0.05, 48, 2.2, 0.26, -0.2);
        b.AddWarmPad(0.05, 55, 2.2, 0.24, 0.2);
        b.AddWarmPad(2.20, 55, 1.1, 0.26, 0.0);
        b.AddSleighBells(0.35, 0.35, 0.13);
        b.AddSleighBells(1.60, 0.45, 0.15);
        b.ApplyReverb(0.35);
        b.NormalizeAndSave(path, 0.86);
    }

    static void GenerateBell(string path)
    {
        var b = new StereoBuffer(2.0);
        b.AddCelesta(0.0, 84, 1.8, 0.55, 0.0);
        b.AddChurchBell(0.0, 72, 1.9, 0.48, 0.0);
        b.AddSleighBells(0.05, 0.35, 0.14);
        b.ApplyReverb(0.35);
        b.NormalizeAndSave(path, 0.85);
    }

    static void GenerateApplause(string path)
    {
        var b = new StereoBuffer(3.6);
        // Synthesized warm crowd applause (layered filtered noise bursts / claps)
        for (int clap = 0; clap < 180; clap++)
        {
            double start = 0.05 + Rng.NextDouble() * 2.8;
            double pan = Rng.NextDouble() * 1.6 - 0.8;
            double vol = (0.06 + Rng.NextDouble() * 0.08);
            // Fade envelope of crowd
            if (start < 0.4) vol *= (start / 0.4);
            if (start > 2.2) vol *= Math.Max(0.1, (3.0 - start) / 0.8);

            int s0 = (int)(start * SampleRate);
            int n = (int)((0.04 + Rng.NextDouble() * 0.035) * SampleRate);
            double lG = Math.Sqrt(0.5 * (1.0 - pan)) * vol;
            double rG = Math.Sqrt(0.5 * (1.0 + pan)) * vol;
            double prev = 0;
            for (int i = 0; i < n && s0 + i < b.Length; i++)
            {
                double t = (double)i / SampleRate;
                double env = Math.Exp(-t * 65.0);
                double white = Rng.NextDouble() * 2.0 - 1.0;
                // Simple bandpass-ish smoothing
                double filt = (white - prev * 0.45) * 0.7;
                prev = white;
                b.L[s0 + i] += filt * env * lG;
                b.R[s0 + i] += filt * env * rG;
            }
        }
        b.AddSleighBells(0.15, 0.6, 0.12);
        b.AddSleighBells(1.20, 0.6, 0.10);
        b.AddCelesta(0.10, 79, 1.0, 0.25, -0.2);
        b.AddCelesta(0.28, 84, 1.4, 0.30, 0.2);
        b.ApplyReverb(0.30);
        b.NormalizeAndSave(path, 0.85);
    }

    static void GenerateFinale(string path)
    {
        var b = new StereoBuffer(7.6);
        // "We Wish You a Merry Christmas" festive celebratory arrangement (G major)
        // D4 | G4 G4 A4 G4 F#4 | E4 E4 E4 | A4 A4 B4 A4 G4 | F#4 D4 D4 | B4 B4 C5 B4 A4 | G4 E4 D4 D4 | E4 A4 F#4 | G4
        double beat = 0.34;
        var melody = new Tuple<double, int, double>[] {
            Tuple.Create(0.0, 62, 1.0),
            Tuple.Create(1.0, 67, 1.0), Tuple.Create(2.0, 67, 0.5), Tuple.Create(2.5, 69, 0.5), Tuple.Create(3.0, 67, 0.5), Tuple.Create(3.5, 66, 0.5),
            Tuple.Create(4.0, 64, 1.0), Tuple.Create(5.0, 64, 1.0), Tuple.Create(6.0, 64, 1.0),
            Tuple.Create(7.0, 69, 1.0), Tuple.Create(8.0, 69, 0.5), Tuple.Create(8.5, 71, 0.5), Tuple.Create(9.0, 69, 0.5), Tuple.Create(9.5, 67, 0.5),
            Tuple.Create(10.0, 66, 1.0), Tuple.Create(11.0, 62, 1.0), Tuple.Create(12.0, 62, 1.0),
            Tuple.Create(13.0, 71, 1.0), Tuple.Create(14.0, 71, 0.5), Tuple.Create(14.5, 72, 0.5), Tuple.Create(15.0, 71, 0.5), Tuple.Create(15.5, 69, 0.5),
            Tuple.Create(16.0, 67, 1.0), Tuple.Create(17.0, 64, 1.0), Tuple.Create(18.0, 62, 0.5), Tuple.Create(18.5, 62, 0.5),
            Tuple.Create(19.0, 64, 1.0), Tuple.Create(20.0, 69, 1.0), Tuple.Create(21.0, 66, 1.0),
            Tuple.Create(22.0, 67, 2.8)
        };

        foreach (var n in melody)
        {
            double t = 0.1 + n.Item1 * beat;
            double d = Math.Max(0.45, n.Item3 * beat * 1.4);
            b.AddCelesta(t, n.Item2 + 12, d + 0.5, 0.42, 0.1);
            b.AddHarp(t, n.Item2, d + 0.4, 0.36, -0.15);
            if (n.Item1 == 1.0 || n.Item1 == 7.0 || n.Item1 == 13.0 || n.Item1 == 22.0)
            {
                b.AddChurchBell(t, n.Item2, 1.8, 0.30, 0.0);
                b.AddSleighBells(t, 0.4, 0.14);
            }
        }

        // Warm chord pads under measures
        b.AddWarmPad(0.1 + 1 * beat, 55, 3 * beat, 0.24, -0.2); // G
        b.AddWarmPad(0.1 + 4 * beat, 48, 3 * beat, 0.24, 0.2);  // C
        b.AddWarmPad(0.1 + 7 * beat, 57, 3 * beat, 0.24, -0.2); // A
        b.AddWarmPad(0.1 + 10 * beat, 50, 3 * beat, 0.24, 0.2); // D
        b.AddWarmPad(0.1 + 13 * beat, 59, 3 * beat, 0.24, -0.2);// B
        b.AddWarmPad(0.1 + 16 * beat, 52, 3 * beat, 0.24, 0.2); // Em
        b.AddWarmPad(0.1 + 19 * beat, 50, 3 * beat, 0.24, -0.2);// D7
        b.AddWarmPad(0.1 + 22 * beat, 55, 3.0, 0.30, 0.0);      // G final
        b.AddWarmPad(0.1 + 22 * beat, 59, 3.0, 0.22, -0.2);
        b.AddWarmPad(0.1 + 22 * beat, 62, 3.0, 0.22, 0.2);

        b.ApplyReverb(0.36);
        b.NormalizeAndSave(path, 0.88);
    }

    static void GenerateBgm(string path)
    {
        // Warm, gentle, looping "Silent Night" (Тихая ночь) in C major, 6/8 time
        double eig = 0.42; // eighth note duration
        double totalDur = 64 * eig + 2.0; // ~28.9 sec
        var b = new StereoBuffer(totalDur);

        // Melody notes: (startEighth, midi, durEighths)
        var mel = new Tuple<double, int, double>[] {
            // Silent night, holy night
            Tuple.Create(0.0, 67, 1.5), Tuple.Create(1.5, 69, 0.5), Tuple.Create(2.0, 67, 1.0), Tuple.Create(3.0, 64, 3.0),
            Tuple.Create(6.0, 67, 1.5), Tuple.Create(7.5, 69, 0.5), Tuple.Create(8.0, 67, 1.0), Tuple.Create(9.0, 64, 3.0),
            // All is calm, all is bright
            Tuple.Create(12.0, 74, 2.0), Tuple.Create(14.0, 74, 1.0), Tuple.Create(15.0, 71, 3.0),
            Tuple.Create(18.0, 72, 2.0), Tuple.Create(20.0, 72, 1.0), Tuple.Create(21.0, 67, 3.0),
            // Round yon virgin, mother and child
            Tuple.Create(24.0, 69, 2.0), Tuple.Create(26.0, 69, 1.0), Tuple.Create(27.0, 72, 1.5), Tuple.Create(28.5, 71, 0.5), Tuple.Create(29.0, 69, 1.0),
            Tuple.Create(30.0, 67, 1.5), Tuple.Create(31.5, 69, 0.5), Tuple.Create(32.0, 67, 1.0), Tuple.Create(33.0, 64, 3.0),
            // Holy infant so tender and mild
            Tuple.Create(36.0, 69, 2.0), Tuple.Create(38.0, 69, 1.0), Tuple.Create(39.0, 72, 1.5), Tuple.Create(40.5, 71, 0.5), Tuple.Create(41.0, 69, 1.0),
            Tuple.Create(42.0, 67, 1.5), Tuple.Create(43.5, 69, 0.5), Tuple.Create(44.0, 67, 1.0), Tuple.Create(45.0, 64, 3.0),
            // Sleep in heavenly peace
            Tuple.Create(48.0, 74, 2.0), Tuple.Create(50.0, 74, 1.0), Tuple.Create(51.0, 77, 1.5), Tuple.Create(52.5, 74, 0.5), Tuple.Create(53.0, 71, 1.0),
            Tuple.Create(54.0, 72, 3.0), Tuple.Create(57.0, 76, 3.0),
            // Sleep in heavenly peace
            Tuple.Create(60.0, 72, 1.0), Tuple.Create(61.0, 67, 1.0), Tuple.Create(62.0, 64, 1.0), Tuple.Create(63.0, 67, 1.5), Tuple.Create(64.5, 65, 0.5), Tuple.Create(65.0, 62, 1.0),
            Tuple.Create(66.0, 60, 4.0)
        };

        // Recompute buffer length to fit 72 eighths cleanly
        double loopLen = 72 * eig;
        b = new StereoBuffer(loopLen);

        foreach (var n in mel)
        {
            double t = n.Item1 * eig;
            double d = n.Item3 * eig + 0.6;
            b.AddCelesta(t, n.Item2 + 12, d, 0.28, 0.15);
            b.AddHarp(t, n.Item2, d, 0.24, -0.15);
        }

        // Gentle 6/8 harp accompaniment arpeggios & warm pads
        // Chords per 6-eighth bar (12 bars): C, C, G7, C, F, C, F, C, G7, C, C-G7, C
        int[][] chords = new int[][] {
            new[] { 48, 55, 60, 64 }, // bar 0: C
            new[] { 48, 55, 60, 64 }, // bar 1: C
            new[] { 43, 55, 59, 62 }, // bar 2: G
            new[] { 48, 55, 60, 64 }, // bar 3: C
            new[] { 41, 53, 57, 60 }, // bar 4: F
            new[] { 48, 55, 60, 64 }, // bar 5: C
            new[] { 41, 53, 57, 60 }, // bar 6: F
            new[] { 48, 55, 60, 64 }, // bar 7: C
            new[] { 43, 53, 59, 62 }, // bar 8: G7
            new[] { 48, 55, 60, 64 }, // bar 9: C
            new[] { 48, 55, 59, 62 }, // bar 10: C/G7
            new[] { 48, 55, 60, 64 }  // bar 11: C
        };

        for (int bar = 0; bar < chords.Length; bar++)
        {
            double barStart = bar * 6 * eig;
            var ch = chords[bar];
            b.AddWarmPad(barStart, ch[0], 6 * eig + 0.3, 0.16, -0.25);
            b.AddWarmPad(barStart, ch[2], 6 * eig + 0.3, 0.13, 0.25);

            int[] pattern = { 0, 1, 2, 3, 2, 1 };
            for (int step = 0; step < 6; step++)
            {
                b.AddHarp(barStart + step * eig, ch[pattern[step]], 1.4, 0.17, -0.3 + step * 0.12);
            }
        }

        b.ApplyReverb(0.38);
        // Smooth fade-in and fade-out for seamless loop
        int fadeSamples = (int)(0.4 * SampleRate);
        for (int i = 0; i < fadeSamples && i < b.Length; i++)
        {
            double k = (double)i / fadeSamples;
            b.L[i] *= k; b.R[i] *= k;
            b.L[b.Length - 1 - i] *= k; b.R[b.Length - 1 - i] *= k;
        }
        b.NormalizeAndSave(path, 0.72);
    }
}
