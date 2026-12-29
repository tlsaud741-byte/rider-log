/* 컴퓨터에서 앱 안 음성 인식을 돌려 본다: bench <ko.tzf> <vad.onnx> <스레드 수> <소리.wav...>
 * 글은 "이름<탭>글"로, 속도와 메모리는 오류 출력으로. 소리는 16kHz 한 채널 16비트 wav(머리 44바이트). */
#include "tinyasr.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <time.h>
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec * 1e-9; }
static float *wav(const char *p, size_t *n) {
    FILE *f = fopen(p, "rb"); if (!f) return NULL;
    fseek(f, 0, SEEK_END); long z = ftell(f) - 44; fseek(f, 44, SEEK_SET);
    short *s = malloc(z); *n = fread(s, 2, z / 2, f); fclose(f);
    float *o = malloc(*n * 4); for (size_t i = 0; i < *n; i++) o[i] = s[i] / 32768.f;
    free(s); return o;
}
/* [{"text":"쿠",..},{"text":"팡",..,"join":true}] → "쿠팡" (시험용이라 낱말 안의 따옴표는 다루지 않는다) */
static void words(const char *j) {
    while ((j = strstr(j, "{\"text\":\"")) != NULL) {
        const char *a = j + 9, *b = strchr(a, '"'), *e = strchr(b, '}'), *k = strstr(b, "\"join\":true");
        if (!(k && k < e)) putchar(' ');
        fwrite(a, 1, b - a, stdout); j = e;
    }
}
int main(int c, char **v) {
    char err[256]; double t = now(), dec = 0, aud = 0, max = 0; int k = 0;
    if (c < 5) return 2;
    tinyasr_models *m = tinyasr_load_file(v[1], v[2], err, sizeof err);
    if (!m) { fprintf(stderr, "%s\n", err); return 1; }
    fprintf(stderr, "모델 열기 %.2f초\n", now() - t);
    tinyasr_set_threads(m, atoi(v[3]));
    for (int i = 4; i < c; i++) {
        size_t n; float *a = wav(v[i], &n); if (!a) continue;
        const char *b = strrchr(v[i], '/'), *s; printf("%s\t", b ? b + 1 : v[i]);
        t = now();
        tinyasr_file *f = tinyasr_file_new(m, "ko", 4, err, sizeof err);
        tinyasr_file_set_context(f, "배민 쿠팡 쿠팡이츠 요기요 배달의민족 미션 주유 기름값 밥값", NULL, NULL, 0);
        tinyasr_file_push(f, a, n); tinyasr_file_finish(f);
        while ((s = tinyasr_file_next(f)) != NULL) words(s);
        double d = now() - t; if (d > max) max = d;
        dec += d; aud += n / 16000.; k++; putchar('\n'); tinyasr_file_free(f); free(a);
    }
    struct rusage u; getrusage(RUSAGE_SELF, &u);
    fprintf(stderr, "%d개, 소리 %.1f초를 %.2f초에 읽음 (실시간의 %.1f배), 하나에 평균 %.0f밀리초·최대 %.0f밀리초, 메모리 최대 %ldMB\n", k, aud, dec, aud / dec, dec / k * 1e3, max * 1e3, u.ru_maxrss / 1024);
    tinyasr_free(m); return k ? 0 : 1;
}
