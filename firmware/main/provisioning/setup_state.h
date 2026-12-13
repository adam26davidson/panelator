/* The mailbox of spec 235 AC-10: the relay task, the portal and the button hand their state to the render task, which
 * copies it before each frame. One critical section that holds no call; nobody waits for anybody. */
#ifndef PANELATOR_SETUP_STATE_H
#define PANELATOR_SETUP_STATE_H

#include <stdbool.h>
#include <stdint.h>

#include "pc_cbor_msg.h"
#include "pc_net.h"

#define SETUP_PORTAL_PASSWORD_CHARS 8U

typedef struct {
  bool portal_running;
  char ssid[PC_NET_SSID_MAX + 1U];
  char password[SETUP_PORTAL_PASSWORD_CHARS + 1U];
  bool code_valid;
  char code[PC_MSG_CODE_CHARS + 1U];
  bool claimed;
  char name[PC_MSG_NAME_MAX + 1U];
  bool button_held;
  uint32_t reset_seconds_left;
  bool reset_release;
} setup_state_t;

/* The portal runs (its network's name and password) or stops. */
void setup_set_portal(bool running, const char* ssid, const char* password);
/* A claim code received on the open connection; NULL when there is none (the connection ended, or `claimed`). */
void setup_set_code(const char* code);
/* `claimed` arrived in this boot; the name is kept in memory only. */
void setup_set_claimed(const char* name);
/* The button's reset hold. */
void setup_set_button(bool held, uint32_t seconds_left, bool release);
/* A consistent copy, for the render task. */
void setup_read(setup_state_t* out);

#endif
