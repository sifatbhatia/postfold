param([string]$Keys = "", [int]$ClickX = 0, [int]$ClickY = 0, [string]$Out = "$env:TEMP\rs_region.png", [int]$X = 0, [int]$Y = 0, [int]$W = 3840, [int]$H = 2400)
$code = @'
using System; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging;
public class M {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, IntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static void Click(int x, int y) { SetCursorPos(x, y); System.Threading.Thread.Sleep(150); mouse_event(2,0,0,0,IntPtr.Zero); mouse_event(4,0,0,0,IntPtr.Zero); }
  public static void Shot(int x, int y, int w, int h, string path) {
    var bmp = new Bitmap(w, h); var g = Graphics.FromImage(bmp); g.CopyFromScreen(x, y, 0, 0, new Size(w, h)); bmp.Save(path, ImageFormat.Png);
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
Add-Type -AssemblyName System.Windows.Forms
[M]::SetProcessDPIAware() | Out-Null
if ($ClickX -gt 0) { [M]::Click($ClickX, $ClickY); Start-Sleep -Milliseconds 600 }
if ($Keys -ne "") { [System.Windows.Forms.SendKeys]::SendWait($Keys); Start-Sleep -Milliseconds 700 }
[M]::Shot($X, $Y, $W, $H, $Out)
