param([string]$Action = "shot", [int]$X = 0, [int]$Y = 0, [string]$Out = "$env:TEMP\resolve.png", [string]$Keys = "")
$code = @'
using System; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging;
public class G {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, IntPtr e);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static void Click(int x, int y) { SetCursorPos(x, y); System.Threading.Thread.Sleep(120); mouse_event(2,0,0,0,IntPtr.Zero); mouse_event(4,0,0,0,IntPtr.Zero); }
  public static string Shot(IntPtr h, string path) {
    RECT r; GetWindowRect(h, out r); int w = r.R - r.L, hh = r.B - r.T;
    var bmp = new Bitmap(w, hh); var g = Graphics.FromImage(bmp); g.CopyFromScreen(r.L, r.T, 0, 0, new Size(w, hh)); bmp.Save(path, ImageFormat.Png);
    return r.L + "," + r.T + " " + w + "x" + hh;
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
Add-Type -AssemblyName System.Windows.Forms
[G]::SetProcessDPIAware() | Out-Null
$p = Get-Process Resolve | Select-Object -First 1
[G]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 400
if ($Action -eq "click") { [G]::Click($X, $Y); Start-Sleep -Milliseconds 700 }
if ($Action -eq "keys") { [System.Windows.Forms.SendKeys]::SendWait($Keys); Start-Sleep -Milliseconds 700 }
[G]::Shot($p.MainWindowHandle, $Out)
