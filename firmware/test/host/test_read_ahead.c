/* The read-ahead of spec 356 AC-2, over a scripted transport that records its calls. */
#include <string.h>

#include "pc_read_ahead.h"
#include "unity.h"

typedef struct {
  int wait_result;
  int waits;
  int last_wait_ms;
  int now_result; /* above 0: that many bytes of `data` */
  const char* data;
  int nows;
  int read_result;
  int reads;
  int last_limit_ms;
  size_t last_len;
} script_t;

static script_t s;
static pc_read_ahead_t ra;
static uint8_t held[8];

static int fake_wait(void* ctx, int wait_ms) {
  script_t* t = ctx;
  t->waits++;
  t->last_wait_ms = wait_ms;
  return t->wait_result;
}

static int fake_read_now(void* ctx, uint8_t* buf, size_t len) {
  script_t* t = ctx;
  t->nows++;
  if (t->now_result <= 0) {
    return t->now_result;
  }
  const size_t n = (size_t)t->now_result < len ? (size_t)t->now_result : len;
  memcpy(buf, t->data, n);
  return (int)n;
}

/* The signature is pc_read_ahead_io_t's. */
/* NOLINTNEXTLINE(bugprone-easily-swappable-parameters) */
static int fake_read(void* ctx, uint8_t* buf, size_t len, int limit_ms) {
  script_t* t = ctx;
  t->reads++;
  t->last_len = len;
  t->last_limit_ms = limit_ms;
  if (t->read_result > 0) {
    memset(buf, 'R', (size_t)t->read_result);
  }
  return t->read_result;
}

void setUp(void) {
  s = (script_t){.wait_result = 1};
  const pc_read_ahead_io_t io = {fake_wait, fake_read_now, fake_read};
  pc_read_ahead_init(&ra, io, &s, held, sizeof held);
}

void tearDown(void) {
}

static void arrives(const char* text) {
  s.data = text;
  s.now_result = (int)strlen(text);
}

static void test_a_partial_record_is_nothing_yet_and_a_later_look_gives_it(void) {
  TEST_ASSERT_EQUAL_INT(PC_LOOK_NOTHING, pc_read_ahead_look(&ra, 70));
  TEST_ASSERT_EQUAL_INT(70, s.last_wait_ms);
  TEST_ASSERT_EQUAL_INT(1, s.nows);
  TEST_ASSERT_EQUAL_INT(0, s.reads);
  arrives("abc");
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 70));
  uint8_t out[8];
  TEST_ASSERT_EQUAL_INT(3, pc_read_ahead_read(&ra, out, sizeof out, 1000));
  TEST_ASSERT_EQUAL_MEMORY("abc", out, 3);
  TEST_ASSERT_EQUAL_INT(0, s.reads);
}

static void test_bytes_come_in_order_for_every_read_size(void) {
  uint8_t out[16];
  arrives("abcdefgh");
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(3, pc_read_ahead_read(&ra, out, 3, 1000)); /* smaller */
  TEST_ASSERT_EQUAL_MEMORY("abc", out, 3);
  TEST_ASSERT_EQUAL_INT(5, pc_read_ahead_read(&ra, out, 5, 1000)); /* equal */
  TEST_ASSERT_EQUAL_MEMORY("defgh", out, 5);
  arrives("ij");
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(2, pc_read_ahead_read(&ra, out, sizeof out, 1000)); /* larger */
  TEST_ASSERT_EQUAL_MEMORY("ij", out, 2);
  TEST_ASSERT_EQUAL_INT(0, s.reads);
}

static void test_with_bytes_held_a_look_leaves_the_transport_alone(void) {
  arrives("ab");
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 100));
  TEST_ASSERT_EQUAL_INT(1, s.waits);
  TEST_ASSERT_EQUAL_INT(1, s.nows);
}

static void test_a_read_with_nothing_held_takes_the_callers_limit(void) {
  uint8_t out[8];
  s.read_result = 2;
  TEST_ASSERT_EQUAL_INT(2, pc_read_ahead_read(&ra, out, 6, 4321));
  TEST_ASSERT_EQUAL_INT(1, s.reads);
  TEST_ASSERT_EQUAL_INT(4321, s.last_limit_ms);
  TEST_ASSERT_EQUAL_UINT(6, s.last_len);
  TEST_ASSERT_EQUAL_INT(0, s.waits);
  s.read_result = -2;
  TEST_ASSERT_EQUAL_INT(-2, pc_read_ahead_read(&ra, out, 6, 10));
}

static void test_an_error_met_by_a_look_goes_to_the_next_read_once(void) {
  uint8_t out[8];
  s.now_result = -2;
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(1, s.nows);
  TEST_ASSERT_EQUAL_INT(-2, pc_read_ahead_read(&ra, out, sizeof out, 10));
  TEST_ASSERT_EQUAL_INT(0, s.reads);
  s.read_result = 0;
  TEST_ASSERT_EQUAL_INT(0, pc_read_ahead_read(&ra, out, sizeof out, 10));
  TEST_ASSERT_EQUAL_INT(1, s.reads);
}

static void test_an_error_never_overtakes_the_bytes_held(void) {
  uint8_t out[8];
  arrives("abcd");
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(2, pc_read_ahead_read(&ra, out, 2, 10));
  s.now_result = -1;
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(2, pc_read_ahead_read(&ra, out, sizeof out, 10));
  TEST_ASSERT_EQUAL_MEMORY("cd", out, 2);
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  TEST_ASSERT_EQUAL_INT(-1, pc_read_ahead_read(&ra, out, sizeof out, 10));
}

static void test_a_wait_that_times_out_is_nothing_and_no_error(void) {
  s.wait_result = 0;
  TEST_ASSERT_EQUAL_INT(PC_LOOK_NOTHING, pc_read_ahead_look(&ra, 10));
  TEST_ASSERT_EQUAL_INT(0, s.nows);
  TEST_ASSERT_EQUAL_INT(0, s.reads);
  s.wait_result = -1;
  TEST_ASSERT_EQUAL_INT(PC_LOOK_FAILED, pc_read_ahead_look(&ra, 10));
  TEST_ASSERT_EQUAL_INT(0, s.nows);
}

static void test_a_new_connection_holds_nothing(void) {
  arrives("abc");
  TEST_ASSERT_EQUAL_INT(PC_LOOK_READABLE, pc_read_ahead_look(&ra, 0));
  const pc_read_ahead_io_t io = {fake_wait, fake_read_now, fake_read};
  pc_read_ahead_init(&ra, io, &s, held, sizeof held);
  s.now_result = 0;
  TEST_ASSERT_EQUAL_INT(PC_LOOK_NOTHING, pc_read_ahead_look(&ra, 0));
}

static void test_the_mask_of_a_masked_frame_belongs_to_the_header(void) {
  pc_ws_head_t head = {0};
  const uint8_t plain[2] = {0x82, 0x05};
  pc_ws_head_note(&head, plain, 2);
  TEST_ASSERT_FALSE(pc_ws_head_mask_due(&head));

  head = (pc_ws_head_t){0};
  const uint8_t masked[4] = {0x82, 0xfe, 0x01, 0x00};
  pc_ws_head_note(&head, masked, 1); /* the header in two pieces */
  TEST_ASSERT_FALSE(pc_ws_head_mask_due(&head));
  pc_ws_head_note(&head, masked + 1, 1);
  pc_ws_head_note(&head, masked + 2, 2); /* the extended length is no mask bit */
  TEST_ASSERT_TRUE(pc_ws_head_mask_due(&head));
  pc_ws_head_mask_took(&head, 3);
  TEST_ASSERT_TRUE(pc_ws_head_mask_due(&head));
  pc_ws_head_mask_took(&head, 1);
  TEST_ASSERT_FALSE(pc_ws_head_mask_due(&head));

  /* A masked frame with no payload has no mask read. */
  head = (pc_ws_head_t){0};
  const uint8_t empty[2] = {0x82, 0x80};
  pc_ws_head_note(&head, empty, 2);
  TEST_ASSERT_FALSE(pc_ws_head_mask_due(&head));
}

int main(void) {
  UNITY_BEGIN();
  RUN_TEST(test_a_partial_record_is_nothing_yet_and_a_later_look_gives_it);
  RUN_TEST(test_bytes_come_in_order_for_every_read_size);
  RUN_TEST(test_with_bytes_held_a_look_leaves_the_transport_alone);
  RUN_TEST(test_a_read_with_nothing_held_takes_the_callers_limit);
  RUN_TEST(test_an_error_met_by_a_look_goes_to_the_next_read_once);
  RUN_TEST(test_an_error_never_overtakes_the_bytes_held);
  RUN_TEST(test_a_wait_that_times_out_is_nothing_and_no_error);
  RUN_TEST(test_a_new_connection_holds_nothing);
  RUN_TEST(test_the_mask_of_a_masked_frame_belongs_to_the_header);
  return UNITY_END();
}
