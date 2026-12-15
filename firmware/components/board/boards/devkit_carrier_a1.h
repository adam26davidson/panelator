/* A1 and A2 share the ESP32-S3-N16R8 pin map in hardware/README.md. Keep the existing board ID.
 *
 * Two cautions from that README:
 * - GPIO48 (signal B) also drives the devkit's RGB LED, so the firmware uses no onboard LED.
 * - GPIO45 (signal A) is a strapping pin, so the firmware configures no pull on it and drives it only after boot.
 */
#ifndef PANELATOR_BOARD_DEVKIT_CARRIER_A1_H
#define PANELATOR_BOARD_DEVKIT_CARRIER_A1_H

#define BOARD_NAME "devkit_carrier_a1"

/* A2's U5 can inhibit the translators for 270 ms after 3V3 rises. Keep the predecessor's startup margin. */
#define BOARD_PANEL_SETTLE_MS 500U

/* The console: UART0, the devkit's USB-to-UART port. */
#define BOARD_CONSOLE_UART_NUM 0

/* The reset button (spec 235 AC-13): the devkit's BOOT button, pressed low, read with the internal pull-up. At boot it
 * selects the ROM's download mode, so the firmware reads it only once the content loop has started. */
#define BOARD_RESET_BUTTON_GPIO 0
#define BOARD_RESET_BUTTON_PRESSED_LEVEL 0

#define BOARD_HUB75_R1_GPIO 42
#define BOARD_HUB75_G1_GPIO 41
#define BOARD_HUB75_B1_GPIO 40
#define BOARD_HUB75_R2_GPIO 2
#define BOARD_HUB75_G2_GPIO 1
#define BOARD_HUB75_B2_GPIO 39
#define BOARD_HUB75_A_GPIO 45 /* strapping pin */
#define BOARD_HUB75_B_GPIO 48 /* also the devkit's RGB LED */
#define BOARD_HUB75_C_GPIO 47
#define BOARD_HUB75_D_GPIO 21
#define BOARD_HUB75_E_GPIO 14
#define BOARD_HUB75_CLK_GPIO 12
#define BOARD_HUB75_LAT_GPIO 11
#define BOARD_HUB75_OE_GPIO 10

#endif
