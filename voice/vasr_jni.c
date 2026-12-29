/* 라이더월렛 ↔ TinyASR 연결 (C API: tinyasr.h). 앱 쪽 짝은 VoiceEngine.java.
 * 하는 일은 셋뿐: 모델 열기, 녹음한 소리를 글로 바꾸기, 닫기. 인터넷·파일 쓰기는 없다. */
#define _GNU_SOURCE
#include <jni.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>
#include "tinyasr.h"

/* 빠른 코어에 이 스레드를 붙인다 (tinyasr.h 의 안드로이드 권장 방법). 돌려주는 값 = 빠른 코어 수, 모르면 0 */
static int pin_to_big_cores(void) {
    int cap[CPU_SETSIZE], n = 0, max = 0, big = 0;
    for (; n < CPU_SETSIZE; n++) {
        char path[64];
        snprintf(path, sizeof path, "/sys/devices/system/cpu/cpu%d/cpu_capacity", n);
        FILE *f = fopen(path, "r");
        if (f == NULL) break;
        if (fscanf(f, "%d", &cap[n]) != 1) cap[n] = 0;
        fclose(f);
        if (cap[n] > max) max = cap[n];
    }
    cpu_set_t set;
    CPU_ZERO(&set);
    for (int i = 0; i < n; i++) if (max > 0 && cap[i] * 10 >= max * 9) { CPU_SET(i, &set); big++; }
    if (big > 0 && sched_setaffinity(0, sizeof set, &set) != 0) return 0;
    return big;
}

typedef struct { void *base; size_t len; const uint8_t *data; } region;

/* APK 안에 압축하지 않고 넣은 파일을 풀지 않고 그대로 읽는다 (폰 저장 공간을 두 배로 쓰지 않게) */
static int map_fd(int fd, int64_t off, int64_t len, region *r) {
    int64_t page = sysconf(_SC_PAGESIZE), skip = off % page;
    if (fd < 0 || off < 0 || len <= 0) return 0;
    r->len = (size_t)(len + skip);
    r->base = mmap(NULL, r->len, PROT_READ, MAP_PRIVATE, fd, (off_t)(off - skip));
    if (r->base == MAP_FAILED) return 0;
    r->data = (const uint8_t *)r->base + skip;
    return 1;
}

JNIEXPORT jlong JNICALL Java_kr_golmok_rider_VoiceEngine_nOpen(JNIEnv *env, jclass c, jint fd1, jlong off1, jlong len1, jint fd2, jlong off2, jlong len2) {
    (void)env; (void)c;
    region a, v;
    char err[256] = "";
    if (!map_fd(fd1, off1, len1, &a)) return 0;
    if (!map_fd(fd2, off2, len2, &v)) { munmap(a.base, a.len); return 0; }
    tinyasr_models *m = tinyasr_load(a.data, (size_t)len1, v.data, (size_t)len2, err, sizeof err);
    munmap(a.base, a.len);
    munmap(v.base, v.len);
    if (m == NULL) return 0;
    int big = pin_to_big_cores();
    tinyasr_set_threads(m, big > 4 ? 4 : big > 0 ? (uint32_t)big : 1);
    return (jlong)(intptr_t)m;
}

/* 16kHz 소리 n개 → 낱말 목록(JSON 배열을 줄바꿈으로 이은 UTF-8). 실패하면 null */
JNIEXPORT jbyteArray JNICALL Java_kr_golmok_rider_VoiceEngine_nRun(JNIEnv *env, jclass c, jlong h, jfloatArray pcm, jint n, jint beam, jbyteArray hint) {
    (void)c;
    tinyasr_models *m = (tinyasr_models *)(intptr_t)h;
    if (m == NULL || pcm == NULL || n < 0 || n > (*env)->GetArrayLength(env, pcm)) return NULL;
    char words[512] = "", err[256];
    if (hint != NULL) {
        jsize k = (*env)->GetArrayLength(env, hint);
        if (k > (jsize)sizeof words - 1) k = sizeof words - 1;
        (*env)->GetByteArrayRegion(env, hint, 0, k, (jbyte *)words);
        words[k] = 0;
    }
    tinyasr_file *f = tinyasr_file_new(m, "ko", (uint32_t)beam, err, sizeof err);
    if (f == NULL) return NULL;
    if (words[0]) tinyasr_file_set_context(f, words, NULL, NULL, 0);
    jfloat *a = (*env)->GetFloatArrayElements(env, pcm, NULL);
    if (a == NULL) { tinyasr_file_free(f); return NULL; }
    tinyasr_file_push(f, a, (size_t)n);
    (*env)->ReleaseFloatArrayElements(env, pcm, a, JNI_ABORT);
    tinyasr_file_finish(f);
    char *out = NULL;
    size_t used = 0;
    const char *s;
    while ((s = tinyasr_file_next(f)) != NULL) {
        size_t k = strlen(s);
        char *p = realloc(out, used + k + 1);
        if (p == NULL) break;
        out = p;
        memcpy(out + used, s, k);
        out[used + k] = '\n';
        used += k + 1;
    }
    tinyasr_file_free(f);
    jbyteArray r = (*env)->NewByteArray(env, (jsize)used);
    if (r != NULL && used > 0) (*env)->SetByteArrayRegion(env, r, 0, (jsize)used, (const jbyte *)out);
    free(out);
    return r;
}

JNIEXPORT void JNICALL Java_kr_golmok_rider_VoiceEngine_nClose(JNIEnv *env, jclass c, jlong h) {
    (void)env; (void)c;
    tinyasr_free((tinyasr_models *)(intptr_t)h);
}
