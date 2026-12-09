// QR pictures and the camera scanner, the phone's counterparts of web/src/QrUi.tsx. The picture is drawn from the same
// matrix the web uses (core/e2ee-device/qr.ts), so a phone can scan a browser's code and the other way round.
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { qrMatrix } from '../../core/e2ee-device/qr';
import { t } from './i18n';
import { Button, Muted } from './ui';
import { elevation, radius, space, usePalette } from './theme';

/** Black on white with its own quiet border, so it stays readable in the dark theme too. */
export function QrImage({ text, label, size = 208 }: { text: string; label: string; size?: number }) {
  const p = usePalette();
  const { d, n } = useMemo(() => {
    const m = qrMatrix(text);
    let path = '';
    m.forEach((row, y) => row.forEach((on, x) => { if (on) path += `M${x} ${y}h1v1h-1z`; }));
    return { d: path, n: m.length };
  }, [text]);
  const border = 2;
  return (
    <View accessibilityRole="image" accessibilityLabel={label}
      style={[{ alignSelf: 'center', width: size, height: size, borderRadius: radius.lg, backgroundColor: '#ffffff', overflow: 'hidden' }, elevation(p, 1)]}>
      <Svg width={size} height={size} viewBox={`${-border} ${-border} ${n + border * 2} ${n + border * 2}`}>
        <Path d={d} fill="#000000" />
      </Svg>
    </View>
  );
}

/** Opens the camera and calls `onText` ONCE with the first QR code it reads. Asks for the camera only when opened. */
export function QrScanner({ onText, onClose }: { onText: (text: string) => void; onClose: () => void }) {
  const p = usePalette();
  const [perm, request] = useCameraPermissions();
  const done = useRef(false);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (perm && !perm.granted && perm.canAskAgain && !asked) { setAsked(true); void request(); }
  }, [perm, asked, request]);
  const denied = !!perm && !perm.granted && (!perm.canAskAgain || asked);
  return (
    <View style={{ gap: space.sm, marginTop: space.sm }}>
      {perm?.granted ? (
        <View style={{ height: 260, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: p.ink }}>
          <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => { if (done.current || !data) return; done.current = true; onText(data); }} />
        </View>
      ) : denied ? (
        <Muted style={{ textAlign: 'center' }}>{t.encCameraDenied}</Muted>
      ) : null}
      {perm?.granted && <Muted style={{ textAlign: 'center' }}>{t.e2ee.scanning}</Muted>}
      <Button label={t.e2ee.scanCancel} kind="ghost" onPress={onClose} />
    </View>
  );
}
