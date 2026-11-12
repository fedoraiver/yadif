param(
    [Parameter(Mandatory = $true)]
    [string] $Executable,

    [Parameter(Mandatory = $true)]
    [string] $ArgumentsJson,

    [ValidateRange(1, 3600)]
    [int] $TimeoutSeconds = 180
)

$ErrorActionPreference = 'Stop'
$executablePath = (Resolve-Path -LiteralPath $Executable).Path
if (-not $ArgumentsJson.TrimStart().StartsWith('[')) {
    throw 'ArgumentsJson must be a JSON array of strings.'
}
$decodedArguments = ConvertFrom-Json -InputObject $ArgumentsJson
$parsedArguments = @()
if ($null -ne $decodedArguments) {
    $parsedArguments = @($decodedArguments)
}
foreach ($argument in $parsedArguments) {
    if ($argument -isnot [string]) {
        throw 'Every process argument must be a string.'
    }
}

if (-not ('YadifOffscreenDesktop' -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class YadifOffscreenDesktop
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo
    {
        public uint cb;
        public string reserved;
        public string desktop;
        public string title;
        public uint x, y, xSize, ySize, xCountChars, yCountChars, fillAttribute, flags;
        public ushort showWindow, reservedSize;
        public IntPtr reservedBytes, standardInput, standardOutput, standardError;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInformation
    {
        public IntPtr process, thread;
        public uint processId, threadId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct BasicJobLimits
    {
        public long processUserTimeLimit, jobUserTimeLimit;
        public uint flags;
        public UIntPtr minimumWorkingSetSize, maximumWorkingSetSize;
        public uint activeProcessLimit;
        public UIntPtr affinity;
        public uint priorityClass, schedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct IoCounters
    {
        public ulong readOperations, writeOperations, otherOperations;
        public ulong readBytes, writeBytes, otherBytes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedJobLimits
    {
        public BasicJobLimits basic;
        public IoCounters io;
        public UIntPtr processMemoryLimit, jobMemoryLimit, peakProcessMemoryUsed, peakJobMemoryUsed;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateDesktopW(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr security);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool CloseDesktop(IntPtr desktop);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcessW(string application, StringBuilder commandLine, IntPtr processSecurity,
        IntPtr threadSecurity, bool inheritHandles, uint flags, IntPtr environment, string directory,
        ref StartupInfo startup, out ProcessInformation information);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr CreateJobObjectW(IntPtr security, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(IntPtr job, int informationClass, ref ExtendedJobLimits limits, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool TerminateProcess(IntPtr process, uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint ResumeThread(IntPtr thread);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr handle);

    private static string QuoteArgument(string value)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char character in value)
        {
            if (character == '\\') { slashes++; }
            else
            {
                result.Append('\\', character == '"' ? slashes * 2 + 1 : slashes);
                result.Append(character);
                slashes = 0;
            }
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }

    public static int Run(string executable, string[] arguments, string directory, int timeoutSeconds)
    {
        string desktopName = "yadif-validation-" + Guid.NewGuid().ToString("N");
        IntPtr desktop = CreateDesktopW(desktopName, IntPtr.Zero, IntPtr.Zero, 0, 0x01FF, IntPtr.Zero);
        if (desktop == IntPtr.Zero) { throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not create the isolated desktop."); }
        IntPtr job = IntPtr.Zero;
        var process = new ProcessInformation();
        bool assigned = false;
        try
        {
            job = CreateJobObjectW(IntPtr.Zero, null);
            if (job == IntPtr.Zero) { throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not create the validation process job."); }
            var limits = new ExtendedJobLimits();
            limits.basic.flags = 0x2000;
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedJobLimits))))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not isolate the validation process tree.");
            }

            var commandLine = new StringBuilder(QuoteArgument(executable));
            foreach (string argument in arguments) { commandLine.Append(' ').Append(QuoteArgument(argument)); }
            var startup = new StartupInfo();
            startup.cb = (uint)Marshal.SizeOf(typeof(StartupInfo));
            startup.desktop = desktopName;
            startup.flags = 0x81;
            startup.showWindow = 0;
            if (!CreateProcessW(executable, commandLine, IntPtr.Zero, IntPtr.Zero, false, 0x08000004,
                IntPtr.Zero, directory, ref startup, out process))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not launch VS Code on the isolated desktop.");
            }
            if (!AssignProcessToJobObject(job, process.process))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not assign the validation process to its isolated job.");
            }
            assigned = true;
            Console.WriteLine("Running process {0} on non-interactive desktop {1}.", process.processId, desktopName);
            if (ResumeThread(process.thread) == 0xFFFFFFFF)
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not resume the validation process.");
            }
            uint waitResult = WaitForSingleObject(process.process, checked((uint)timeoutSeconds * 1000));
            if (waitResult == 0x102)
            {
                TerminateJobObject(job, 124);
                WaitForSingleObject(process.process, 10000);
                Console.Error.WriteLine("Offscreen VS Code validation timed out after {0} seconds.", timeoutSeconds);
                return 124;
            }
            if (waitResult != 0) { throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not wait for the validation process."); }
            uint exitCode;
            if (!GetExitCodeProcess(process.process, out exitCode))
            {
                throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not read the validation exit code.");
            }
            return exitCode <= Int32.MaxValue ? (int)exitCode : 1;
        }
        finally
        {
            if (process.process != IntPtr.Zero && !assigned) { TerminateProcess(process.process, 1); }
            if (process.thread != IntPtr.Zero) { CloseHandle(process.thread); }
            if (process.process != IntPtr.Zero) { CloseHandle(process.process); }
            if (job != IntPtr.Zero) { CloseHandle(job); }
            CloseDesktop(desktop);
        }
    }
}
'@
}

$env:ELECTRON_RUN_AS_NODE = $null
$exitCode = [YadifOffscreenDesktop]::Run($executablePath, [string[]] $parsedArguments, (Get-Location).Path, $TimeoutSeconds)
exit $exitCode
