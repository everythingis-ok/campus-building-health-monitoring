"""Launch the vendor's real Hi3861 burner; never emulate its protocol.

Use DevEco Device Tool Upload or BurnTool's own Download button. This helper
only locates the executable / firmware and optionally lists serial ports.
"""
import argparse
from pathlib import Path
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--tool', type=Path, help='Full path to vendor BurnTool.exe')
    parser.add_argument('--firmware', type=Path, help='Compiled allinone.bin to select in BurnTool')
    parser.add_argument('--list-ports', action='store_true')
    parser.add_argument('--launch', action='store_true', help='Open vendor burner GUI; does not flash automatically')
    args = parser.parse_args()
    project = Path(__file__).resolve().parents[1]
    tool = args.tool or project.parent / 'app/DevTools_Hi3861V100_v1.0/burntool/BurnTool.exe'
    firmware = args.firmware or project / 'output/firmware/Hi3861_wifiiot_app_allinone.bin'
    if args.list_ports:
        try:
            from serial.tools import list_ports
        except ImportError:
            if sys.platform != 'win32':
                parser.exit(2, 'Install pyserial to list serial ports on this system.\n')
            # The supplied Python 3.8 bundle has no pyserial. Read the Windows
            # serial device map directly instead of requiring another install.
            import winreg
            ports = []
            try:
                with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                                   r'HARDWARE\DEVICEMAP\SERIALCOMM') as key:
                    index = 0
                    while True:
                        try:
                            device, port, _ = winreg.EnumValue(key, index)
                            ports.append((port, device))
                            index += 1
                        except OSError:
                            break
            except FileNotFoundError:
                pass
            for port, device in sorted(ports):
                print(f'{port}: {device}')
        else:
            ports = [(p.device, p.description) for p in list_ports.comports()]
            for port, description in ports:
                print(f'{port}: {description}')
        if not ports:
            print('No serial ports detected. Check the USB cable, driver and Device Manager.')
        return
    if not firmware.is_file() or firmware.stat().st_size == 0:
        parser.exit(2, f'Firmware not found: {firmware}\nRun build_firmware.ps1 first.\n')
    print(f'Firmware: {firmware.resolve()}')
    print('Choose this allinone image at address 0x0 in the vendor burner.')
    print('Set the correct COM port and 921600 baud; click Connect/Download, then press RESET.')
    print('Only the vendor Download success result confirms flashing. See firmware/README.md.')
    if args.launch:
        if sys.platform != 'win32' or not tool.is_file():
            parser.exit(2, f'BurnTool not found: {tool}\n')
        subprocess.Popen([str(tool.resolve())], cwd=str(tool.resolve().parent),
                         creationflags=subprocess.CREATE_NO_WINDOW)
        print('Vendor GUI opened. Flashing has not started.')


if __name__ == '__main__':
    main()
