#include "identity.h"

#include <string.h>

#include "console.h"
#include "esp_log.h"
#include "esp_random.h"
#include "mbedtls/ctr_drbg.h"
#include "mbedtls/ecdsa.h"
#include "mbedtls/ecp.h"
#include "mbedtls/platform_util.h"
#include "mbedtls/sha256.h"
#include "nvs.h"
#include "panelator_core.h"

#define NAMESPACE "identity"
#define KEY "p256"
#define SCALAR_BYTES 32U

static const char* const TAG = "panelator";
/* The signed bytes of a nonce (spec 232 AC-5): this text, one 0x00, the nonce. */
static const char k_domain[] = "panelator-relay-auth-v1";

static mbedtls_ecp_keypair s_key;
static uint8_t s_point[PC_MSG_POINT_BYTES];
static char s_fingerprint[PC_KEY_FINGERPRINT_CHARS + 1U];
static bool s_ready;

static int random_bytes(void* ctx, unsigned char* out, size_t length) {
  (void)ctx;
  esp_fill_random(out, length);
  return 0;
}

/* The public point of the key, and the fingerprint of it. */
static bool derive_public(void) {
  size_t length = 0;
  if (mbedtls_ecp_keypair_calc_public(&s_key, random_bytes, NULL) != 0 ||
      mbedtls_ecp_write_public_key(&s_key, MBEDTLS_ECP_PF_UNCOMPRESSED, &length, s_point, sizeof s_point) != 0 ||
      length != sizeof s_point) {
    return false;
  }
  pc_key_fingerprint(s_point, s_fingerprint);
  return true;
}

/* A new key from a generator seeded by esp_fill_random. */
static bool generate(uint8_t scalar[SCALAR_BYTES]) {
  mbedtls_ctr_drbg_context drbg;
  mbedtls_ctr_drbg_init(&drbg);
  bool made = mbedtls_ctr_drbg_seed(&drbg, random_bytes, NULL, (const unsigned char*)"panelator", 9) == 0 &&
              mbedtls_ecp_gen_key(MBEDTLS_ECP_DP_SECP256R1, &s_key, mbedtls_ctr_drbg_random, &drbg) == 0 &&
              mbedtls_ecp_write_key_ext(&s_key, &(size_t){0}, scalar, SCALAR_BYTES) == 0;
  mbedtls_ctr_drbg_free(&drbg);
  return made && derive_public();
}

static bool write_scalar(nvs_handle_t handle, const uint8_t scalar[SCALAR_BYTES]) {
  const esp_err_t err = nvs_set_blob(handle, KEY, scalar, SCALAR_BYTES);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs write identity: %s", esp_err_to_name(err));
    return false;
  }
  return nvs_commit(handle) == ESP_OK;
}

/* The scalar of NVS, when it is 32 bytes and one from 1 to n - 1. */
typedef enum { STORED_NONE, STORED_VALID, STORED_BAD, STORED_ERROR } stored_t;

static stored_t read_stored(nvs_handle_t handle) {
  size_t length = 0;
  esp_err_t err = nvs_get_blob(handle, KEY, NULL, &length);
  if (err == ESP_ERR_NVS_NOT_FOUND) {
    return STORED_NONE;
  }
  if (err != ESP_OK) {
    return STORED_ERROR;
  }
  if (length != SCALAR_BYTES) {
    return STORED_BAD;
  }
  uint8_t scalar[SCALAR_BYTES];
  err = nvs_get_blob(handle, KEY, scalar, &length);
  stored_t result = STORED_ERROR;
  if (err == ESP_OK && length == SCALAR_BYTES) {
    /* The read refuses a scalar outside 1 to n - 1. */
    result =
        mbedtls_ecp_read_key(MBEDTLS_ECP_DP_SECP256R1, &s_key, scalar, SCALAR_BYTES) == 0 && derive_public() ? STORED_VALID : STORED_BAD;
  }
  mbedtls_platform_zeroize(scalar, sizeof scalar);
  return result;
}

pc_identity_state_t identity_init(void) {
  pc_identity_state_t state = PC_IDENTITY_FAILED;
  mbedtls_ecp_keypair_init(&s_key);
  s_ready = false;
  nvs_handle_t handle = 0;
  const esp_err_t err = nvs_open(NAMESPACE, NVS_READWRITE, &handle);
  if (err != ESP_OK) {
    ESP_LOGW(TAG, "nvs open identity: %s", esp_err_to_name(err));
  } else {
    const stored_t stored = read_stored(handle);
    if (stored == STORED_VALID) {
      state = PC_IDENTITY_LOADED;
      s_ready = true;
    } else if (stored != STORED_ERROR) {
      uint8_t scalar[SCALAR_BYTES];
      if (generate(scalar) && write_scalar(handle, scalar)) {
        state = stored == STORED_NONE ? PC_IDENTITY_CREATED : PC_IDENTITY_REPLACED;
        s_ready = true;
      }
      mbedtls_platform_zeroize(scalar, sizeof scalar);
    }
    nvs_close(handle);
  }
  if (!s_ready) {
    mbedtls_ecp_keypair_free(&s_key);
    mbedtls_ecp_keypair_init(&s_key);
  }
  char line[PC_LINE_MAX];
  if (pc_format_identity(line, sizeof line, state, s_ready ? s_fingerprint : NULL) > 0) {
    console_line(line);
  }
  return state;
}

bool identity_ready(void) {
  return s_ready;
}

const char* identity_fingerprint(void) {
  return s_fingerprint;
}

bool identity_sign(const uint8_t nonce[PC_MSG_NONCE_BYTES], uint8_t point[PC_MSG_POINT_BYTES], uint8_t signature[PC_MSG_SIGNATURE_BYTES]) {
  if (!s_ready) {
    return false;
  }
  uint8_t signed_bytes[sizeof k_domain + PC_MSG_NONCE_BYTES]; /* the domain's NUL is the separator */
  memcpy(signed_bytes, k_domain, sizeof k_domain);
  memcpy(signed_bytes + sizeof k_domain, nonce, PC_MSG_NONCE_BYTES);
  uint8_t hash[32];
  if (mbedtls_sha256(signed_bytes, sizeof signed_bytes, hash, 0) != 0) {
    return false;
  }
  mbedtls_ecp_group group;
  mbedtls_mpi d;
  mbedtls_mpi r;
  mbedtls_mpi s;
  mbedtls_ecp_group_init(&group);
  mbedtls_mpi_init(&d);
  mbedtls_mpi_init(&r);
  mbedtls_mpi_init(&s);
  const bool signed_ok = mbedtls_ecp_export(&s_key, &group, &d, NULL) == 0 &&
                         mbedtls_ecdsa_sign_det_ext(&group, &r, &s, &d, hash, sizeof hash, MBEDTLS_MD_SHA256, random_bytes, NULL) == 0 &&
                         mbedtls_mpi_write_binary(&r, signature, 32) == 0 && mbedtls_mpi_write_binary(&s, signature + 32, 32) == 0;
  mbedtls_ecp_group_free(&group);
  mbedtls_mpi_free(&d);
  mbedtls_mpi_free(&r);
  mbedtls_mpi_free(&s);
  if (signed_ok) {
    memcpy(point, s_point, PC_MSG_POINT_BYTES);
  }
  return signed_ok;
}
