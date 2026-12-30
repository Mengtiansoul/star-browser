using System;
using System.Runtime.InteropServices;

namespace FxDesktop {
    public static class Launcher {
        const uint DESKTOP_ALL_ACCESS = 0x01FF;
        const uint CREATE_NO_WINDOW = 0x08000000;
        const uint NORMAL_PRIORITY_CLASS = 0x00000020;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct STARTUPINFO {
            public int cb;
            public string lpReserved;
            public string lpDesktop;
            public string lpTitle;
            public int dwX, dwY, dwXSize, dwYSize;
            public int dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
            public short wShowWindow, cbReserved2;
            public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct PROCESS_INFORMATION {
            public IntPtr hProcess, hThread;
            public int dwProcessId, dwThreadId;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr CreateDesktopW(string lpszDesktop, IntPtr lpszDevice, IntPtr pDevmode, int dwFlags, uint dwDesiredAccess, IntPtr lpsa);

        [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern IntPtr OpenDesktopW(string lpszDesktop, int dwFlags, bool fInherit, uint dwDesiredAccess);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        static extern bool CreateProcessW(string lpApplicationName, string lpCommandLine, IntPtr lpProcessAttributes, IntPtr lpThreadAttributes, bool bInheritHandles, uint dwCreationFlags, IntPtr lpEnvironment, string lpCurrentDirectory, ref STARTUPINFO lpStartupInfo, out PROCESS_INFORMATION lpProcessInformation);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        static extern bool CloseHandle(IntPtr hObject);

        static string Quote(string s) {
            // Windows command-line quoting: escape embedded quotes then wrap in quotes
            return "\"" + (s ?? "").Replace("\"", "\\\"") + "\"";
        }

        public static int Main(string[] args) {
            // usage: desk-launcher.exe <desktop-name> <exe-path> [args...]
            // 例: fx-desk-launcher.exe FxBrowse "C:\Program Files\nodejs\node.exe" "D:\...\host.mjs"
            if (args.Length < 2) { Console.Error.WriteLine("usage: desk-launcher <desktop> <exe> [args...]"); return 2; }
            string desktop = args[0];
            string workdir = null;
            // optional: exit code printed with --wait-exit; keep simple: always wait for child
            string exe = args[1];
            System.Text.StringBuilder sb = new System.Text.StringBuilder();
            sb.Append(Quote(exe));
            for (int i = 2; i < args.Length; i++) { sb.Append(' '); sb.Append(Quote(args[i])); }
            string cmdline = sb.ToString();

            IntPtr hDesk = OpenDesktopW(desktop, 0, false, DESKTOP_ALL_ACCESS);
            if (hDesk == IntPtr.Zero) {
                hDesk = CreateDesktopW(desktop, IntPtr.Zero, IntPtr.Zero, 0, DESKTOP_ALL_ACCESS, IntPtr.Zero);
                if (hDesk == IntPtr.Zero) {
                    Console.Error.WriteLine("CreateDesktop failed: " + Marshal.GetLastWin32Error());
                    return 3;
                }
            }

            STARTUPINFO si = new STARTUPINFO();
            si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
            si.lpDesktop = desktop;
            PROCESS_INFORMATION pi;
            bool ok = CreateProcessW(null, cmdline, IntPtr.Zero, IntPtr.Zero, false, CREATE_NO_WINDOW | NORMAL_PRIORITY_CLASS, IntPtr.Zero, workdir, ref si, out pi);
            if (!ok) {
                Console.Error.WriteLine("CreateProcess failed: " + Marshal.GetLastWin32Error());
                return 4;
            }
            Console.WriteLine("started pid=" + pi.dwProcessId + " on desktop=" + desktop);
            WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
            CloseHandle(pi.hProcess);
            CloseHandle(pi.hThread);
            CloseHandle(hDesk);
            return 0;
        }
    }
}
