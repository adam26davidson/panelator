/* The board the image is built for (spec 123 AC-1). Every other file reaches pins through this header only. */
#ifndef PANELATOR_BOARD_H
#define PANELATOR_BOARD_H

#include "sdkconfig.h"

#if defined(CONFIG_PANELATOR_BOARD_DEVKIT_CARRIER_A1)
#include "devkit_carrier_a1.h"
#else
#error "No board selected: see the PANELATOR_BOARD choice in components/board/Kconfig"
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* The fourteen HUB75 signals, as GPIO numbers. */
typedef struct {
  int r1;
  int g1;
  int b1;
  int r2;
  int g2;
  int b2;
  int a;
  int b;
  int c;
  int d;
  int e;
  int clk;
  int lat;
  int oe;
} board_hub75_pins_t;

static inline board_hub75_pins_t board_hub75_pins(void) {
  const board_hub75_pins_t pins = {
      .r1 = BOARD_HUB75_R1_GPIO,
      .g1 = BOARD_HUB75_G1_GPIO,
      .b1 = BOARD_HUB75_B1_GPIO,
      .r2 = BOARD_HUB75_R2_GPIO,
      .g2 = BOARD_HUB75_G2_GPIO,
      .b2 = BOARD_HUB75_B2_GPIO,
      .a = BOARD_HUB75_A_GPIO,
      .b = BOARD_HUB75_B_GPIO,
      .c = BOARD_HUB75_C_GPIO,
      .d = BOARD_HUB75_D_GPIO,
      .e = BOARD_HUB75_E_GPIO,
      .clk = BOARD_HUB75_CLK_GPIO,
      .lat = BOARD_HUB75_LAT_GPIO,
      .oe = BOARD_HUB75_OE_GPIO,
  };
  return pins;
}

#ifdef __cplusplus
}
#endif

#endif
