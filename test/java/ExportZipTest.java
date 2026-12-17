package kr.golmok.rider;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/** 내보내기 zip 에 흔들림 원시값이 같이 들어가는지 시험한다. node test/exportzip.test.js 가 javac 로 돌린다. */
public class ExportZipTest {
    static int fails = 0;
    static void check(boolean ok, String name) { System.out.println((ok ? "PASS " : "FAIL ") + name); if (!ok) fails++; }

    public static void main(String[] a) throws Exception {
        File d = Files.createTempDirectory("ez").toFile();
        File src = new File(d, "src.zip"), dst = new File(d, "dst.zip");
        try (ZipOutputStream z = new ZipOutputStream(new java.io.FileOutputStream(src))) {
            z.putNextEntry(new ZipEntry("points.csv")); z.write("가,나\n1,2\n".getBytes(StandardCharsets.UTF_8)); z.closeEntry();
            z.putNextEntry(new ZipEntry("photos/stop_1.jpg")); z.write(new byte[]{1, 2, 3}); z.closeEntry();
        }
        File r1 = new File(d, "sensor_raw_11.csv"), r2 = new File(d, "sensor_raw_12.csv");
        Files.write(r1.toPath(), "time_ms,trip,ax,ay,az,gx,gy,gz\n1,11,0,0,0,0,0,9.8\n".getBytes(StandardCharsets.UTF_8));
        Files.write(r2.toPath(), "time_ms,trip,ax,ay,az,gx,gy,gz\n2,12,0,0,0,0,0,9.8\n".getBytes(StandardCharsets.UTF_8));
        int n = ExportZip.merge(src, dst, new File[]{ r1, r2 });
        check(n == 2, "원시 파일 2개가 들어간다");
        try (ZipFile z = new ZipFile(dst)) {
            check(z.getEntry("points.csv") != null && z.getEntry("photos/stop_1.jpg") != null, "원래 항목이 그대로 있다");
            check(z.getEntry("sensor_raw_11.csv") != null && z.getEntry("sensor_raw_12.csv") != null, "원시 파일이 zip 안에 있다");
            String t = new String(z.getInputStream(z.getEntry("points.csv")).readAllBytes(), StandardCharsets.UTF_8);
            check(t.equals("가,나\n1,2\n"), "한글 내용이 깨지지 않는다");
            String r = new String(z.getInputStream(z.getEntry("sensor_raw_11.csv")).readAllBytes(), StandardCharsets.UTF_8);
            check(r.startsWith("time_ms,trip") && r.contains("11,0,0,0,0,0,9.8"), "원시 내용이 그대로다");
        }
        check(r1.exists() && r2.exists(), "원시 파일은 지우지 않는다(다시 내보내도 들어감)");
        int n2 = ExportZip.merge(dst, new File(d, "dst2.zip"), new File[]{ r1 });
        check(n2 == 0, "이미 들어 있으면 두 번 넣지 않는다");
        System.out.println(fails == 0 ? "ALL OK" : "FAILED " + fails);
        System.exit(fails == 0 ? 0 : 1);
    }
}
