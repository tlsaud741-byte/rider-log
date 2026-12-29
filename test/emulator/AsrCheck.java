package kr.golmok.rider;

import android.content.res.AssetManager;

import java.io.File;
import java.lang.reflect.Field;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.util.Arrays;

/** 가상 폰에서만 쓰는 확인: 설치된 앱(APK) 속 부품과 모델로 소리 파일을 읽어 "이름<탭>글"로 찍는다. 앱에는 들어가지 않는다.
 *  CLASSPATH=<APK>:<이 파일의 dex> app_process / kr.golmok.rider.AsrCheck <APK> <libvasr.so> <소리 폴더> */
public final class AsrCheck {
    public static void main(String[] a) throws Throwable {
        try { System.load(a[0] + "!/lib/x86_64/libvasr.so"); } catch (Throwable e) { System.out.println("# APK 안에서 바로 못 열어 따로 꺼낸 것을 씀: " + e.getMessage()); System.load(a[1]); }
        for (String f : new String[]{"libTried", "libOk"}) { Field x = VoiceEngine.class.getDeclaredField(f); x.setAccessible(true); x.setBoolean(null, true); }
        AssetManager am = AssetManager.class.getDeclaredConstructor().newInstance();
        AssetManager.class.getMethod("addAssetPath", String.class).invoke(am, a[0]);
        long t = System.nanoTime(), h = VoiceEngine.open(am);
        System.out.println("# 모델 열기 " + (System.nanoTime() - t) / 1000000 + "밀리초" + (h == 0 ? " 실패" : ""));
        if (h == 0) System.exit(1);
        File[] fs = new File(a[2]).listFiles((d, n) -> n.endsWith(".wav"));
        Arrays.sort(fs);
        for (File f : fs) {
            byte[] b = Files.readAllBytes(f.toPath());
            ByteBuffer s = ByteBuffer.wrap(b, 44, b.length - 44).order(ByteOrder.LITTLE_ENDIAN);
            float[] pcm = new float[(b.length - 44) / 2];
            for (int i = 0; i < pcm.length; i++) pcm[i] = s.getShort() / 32768f;
            t = System.nanoTime();
            String r = VoiceEngine.read(h, pcm, pcm.length, 4);
            System.out.println(f.getName() + "\t" + r);
            System.out.println("# " + pcm.length / 16 + "밀리초 소리를 " + (System.nanoTime() - t) / 1000000 + "밀리초에 읽음");
        }
        System.out.println("# 빈 소리 → [" + VoiceEngine.read(h, new float[16000], 16000, 4) + "]");
        VoiceEngine.nClose(h);
        System.exit(0);
    }
}
