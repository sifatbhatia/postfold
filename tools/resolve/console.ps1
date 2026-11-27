param([string]$Text = "", [string]$TextFile = "", [string]$Out = "$env:TEMP\resolve_console.png")
if ($TextFile -ne "") { $Text = (Get-Content $TextFile -Raw).Trim() }
# Pastes one line into Resolve's console (Workspace > Console, F6) and presses Enter.
$code = @'
using System; using System.Runtime.InteropServices; using System.Drawing; using System.Drawing.Imaging;
public class C {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, uint d, IntPtr e);
  public static void Click(int x, int y) { SetCursorPos(x, y); System.Threading.Thread.Sleep(150); mouse_event(2,0,0,0,IntPtr.Zero); mouse_event(4,0,0,0,IntPtr.Zero); }
  public static void Shot(int x, int y, int w, int h, string path) {
    var bmp = new Bitmap(w, h); var g = Graphics.FromImage(bmp); g.CopyFromScreen(x, y, 0, 0, new Size(w, h)); bmp.Save(path, ImageFormat.Png);
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies System.Drawing
Add-Type -AssemblyName System.Windows.Forms
[C]::SetProcessDPIAware() | Out-Null
[C]::Click(1872, 1660)
Start-Sleep -Milliseconds 300
for ($i = 0; $i -lt 8; $i++) { try { Set-Clipboard -Value $Text; break } catch { Start-Sleep -Milliseconds 400 } }
[System.Windows.Forms.SendKeys]::SendWait("^v")
Start-Sleep -Milliseconds 250
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Start-Sleep -Milliseconds 1500
[C]::Shot(1230, 640, 1290, 1060, $Out)
