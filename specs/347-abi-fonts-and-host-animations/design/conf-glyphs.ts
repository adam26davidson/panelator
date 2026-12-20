// Glyph subsets behind the spec 347 design stories: only the code points these stories draw. Not a story file.
// Each glyph is its width and its rows top to bottom, each row as hex (2 digits a row for 8 wide, 4 for 16),
// the most significant bit leftmost. Every glyph here fills its whole cell (Unifont: BBX w 16 0 -2 with
// ascent 14; Spleen 8x16: BBX 8 16 0 -4 with ascent 12), so row 0 is the cell's top row.
//
// Font 3, GNU Unifont 18.0.02 (unifont-18.0.02.bdf.gz, SHA-256
// 3d73068bacf35522cd5f6d13bdc7491f933e320a7c04662162b61b05700085aa). Its COPYRIGHT property:
//   Copyright (C) 1998-2026 Roman Czyborra, Paul Hardy, Qianqian Fang, Andrew Miller, Johnnie Weaver,
//   David Corbett, Ælla Chiana Moskopp, Rebecca Bettencourt, Minseo Lee, Ho-Seok Ee, et al.
// Dual-licensed; used here, as spec 347 AC-2 uses it, under the SIL Open Font License 1.1, whose text (the
// release's OFL-1.1.txt) is at the end of this file.
//
// Font 4, Unscii-8 2.1 by Viznut (https://github.com/viznut/unscii, commit
// 257b4dfeb50651510fe8b9cf4f151a148a4490e4, fontfiles/unscii-8.hex). Its README.md: "You can consider it
// Public Domain (or CC-0) except for the files derived from or containing parts of Roman Czyborra's Unifont
// project (unifont.hex, hex2bdf.pl, unscii-16-full.*) which fall under GPL". unscii-8.hex is none of those.
//
// Font 2, Spleen 8x16 2.3.0 (sdk/conformance/fonts/spleen-8x16.bdf), BSD 2-Clause, Copyright (c) 2018-2026,
// Frederic Cambus; the notice is in sdk/conformance/fonts/LICENSE-spleen and in
// specs/107-widget-abi-and-rust-sdk/design/spike-pixels.ts.

export interface Glyph {
  /** The advance and the bitmap's width: 8 or 16. */
  w: number;
  /** The rows, top to bottom, w / 4 hex digits each. */
  rows: string;
}

/** Font 3: Unifont, cell height 16, ascent 14. A code point not here and not in Unifont advances 16. */
export const UNIFONT: Record<string, Glyph> = {
  "\t": { w: 16, rows: "AAAA000180000001800022F9A2203E21A2202221800000018000000180005555" }, // U+0009
  " ": { w: 8, rows: "00000000000000000000000000000000" }, // U+0020
  ",": { w: 8, rows: "00000000000000000000000018080810" }, // U+002C
  "0": { w: 8, rows: "00000000182442464A52624224180000" }, // U+0030
  "1": { w: 8, rows: "000000000818280808080808083E0000" }, // U+0031
  "2": { w: 8, rows: "000000003C4242020C102040407E0000" }, // U+0032
  "3": { w: 8, rows: "000000003C4242021C020242423C0000" }, // U+0033
  "4": { w: 8, rows: "00000000040C142444447E0404040000" }, // U+0034
  "5": { w: 8, rows: "000000007E4040407C020202423C0000" }, // U+0035
  "7": { w: 8, rows: "000000007E0202040404080808080000" }, // U+0037
  "8": { w: 8, rows: "000000003C4242423C424242423C0000" }, // U+0038
  "9": { w: 8, rows: "000000003C4242423E02020204380000" }, // U+0039
  ":": { w: 8, rows: "00000000000018180000001818000000" }, // U+003A
  "G": { w: 8, rows: "000000003C424240404E4242463A0000" }, // U+0047
  "[": { w: 8, rows: "0000000E080808080808080808080E00" }, // U+005B
  "]": { w: 8, rows: "00000070101010101010101010107000" }, // U+005D
  "a": { w: 8, rows: "0000000000003C42023E4242463A0000" }, // U+0061
  "e": { w: 8, rows: "0000000000003C42427E4040423C0000" }, // U+0065
  "i": { w: 8, rows: "000000080800180808080808083E0000" }, // U+0069
  "n": { w: 8, rows: "0000000000005C624242424242420000" }, // U+006E
  "o": { w: 8, rows: "0000000000003C4242424242423C0000" }, // U+006F
  "r": { w: 8, rows: "0000000000005C624240404040400000" }, // U+0072
  "t": { w: 8, rows: "000000001010107C10101010100C0000" }, // U+0074
  "u": { w: 8, rows: "000000000000424242424242463A0000" }, // U+0075
  "\u00df": { w: 8, rows: "000000003844444858444242524C0000" }, // U+00DF
  "\u00fc": { w: 8, rows: "000024240000424242424242463A0000" }, // U+00FC
  "\u0301": { w: 8, rows: "0C300000000000000000000000000000" }, // U+0301
  "\u2196": { w: 8, rows: "00000000007860504804020000000000" }, // U+2196
  "\u2198": { w: 8, rows: "00000000004020120A061E0000000000" }, // U+2198
  "\u304b": { w: 16, rows: "0000000008000400046047103C88089808800880108011002500220000000000" }, // U+304B
  "\u306a": { w: 16, rows: "00000400020002803F0004700818082010401040204003C00460045003800000" }, // U+306A
  "\u308a": { w: 16, rows: "0000100009800A400C200C200820082008200820004000400080010002000000" }, // U+308A
  "\u4e0a": { w: 16, rows: "02000200020002000200020003F80200020002000200020002000200FFFE0000" }, // U+4E0A
  "\u4eac": { w: 16, rows: "02000100FFFE000000001FF01010101010101FF0010011101108210445040200" }, // U+4EAC
  "\u6771": { w: 16, rows: "01000100FFFE010001003FF821083FF821083FF82388054009203118C1060100" }, // U+6771
};

/** Font 4: Unscii-8, cell height 8; a 16-digit glyph is 8 wide, a 32-digit one 16. A code point not here advances 8. */
export const UNSCII8: Record<string, Glyph> = {
  " ": { w: 8, rows: "0000000000000000" }, // U+0020
  "1": { w: 8, rows: "1838181818187E00" }, // U+0031
  "2": { w: 8, rows: "3C660C1830607E00" }, // U+0032
  "3": { w: 8, rows: "3C66061C06663C00" }, // U+0033
  "A": { w: 8, rows: "183C66667E666600" }, // U+0041
  "b": { w: 8, rows: "60607C6666667C00" }, // U+0062
  "c": { w: 8, rows: "00003C6060603C00" }, // U+0063
  "\u2192": { w: 8, rows: "00080CFEFE0C0800" }, // U+2192
  "\u2550": { w: 8, rows: "0000FF00FF000000" }, // U+2550
  "\u2554": { w: 8, rows: "00007F606F6C6C6C" }, // U+2554
  "\u2557": { w: 8, rows: "0000FC0CEC6C6C6C" }, // U+2557
};

/** Font 2: Spleen 8x16, cell height 16. A code point not here advances 8 (the bounding box width). */
export const SPLEEN16: Record<string, Glyph> = {
  " ": { w: 8, rows: "00000000000000000000000000000000" }, // U+0020
  "G": { w: 8, rows: "00007EC0C0C0DEC6C6C6C67E00000000" }, // U+0047
  "e": { w: 8, rows: "00000000007EC6C6FEC0C07E00000000" }, // U+0065
  "r": { w: 8, rows: "00000000007EC6C0C0C0C0C000000000" }, // U+0072
  "\u00df": { w: 8, rows: "000078CCCCCCD8CCC6C6D6DC00000000" }, // U+00DF
  "\u00fc": { w: 8, rows: "00006C6C00C6C6C6C6C6C67E00000000" }, // U+00FC
};

/*
   The SIL Open Font License version 1.1 is copied below, and is also
   available with a FAQ at http://scripts.sil.org/OFL.


   -----------------------------------------------------------
   SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
   -----------------------------------------------------------

   PREAMBLE
   The goals of the Open Font License (OFL) are to stimulate worldwide
   development of collaborative font projects, to support the font creation
   efforts of academic and linguistic communities, and to provide a free and
   open framework in which fonts may be shared and improved in partnership
   with others.

   The OFL allows the licensed fonts to be used, studied, modified and
   redistributed freely as long as they are not sold by themselves. The
   fonts, including any derivative works, can be bundled, embedded,
   redistributed and/or sold with any software provided that any reserved
   names are not used by derivative works. The fonts and derivatives,
   however, cannot be released under any other type of license. The
   requirement for fonts to remain under this license does not apply
   to any document created using the fonts or their derivatives.

   DEFINITIONS
   "Font Software" refers to the set of files released by the Copyright
   Holder(s) under this license and clearly marked as such. This may
   include source files, build scripts and documentation.

   "Reserved Font Name" refers to any names specified as such after the
   copyright statement(s).

   "Original Version" refers to the collection of Font Software components as
   distributed by the Copyright Holder(s).

   "Modified Version" refers to any derivative made by adding to, deleting,
   or substituting -- in part or in whole -- any of the components of the
   Original Version, by changing formats or by porting the Font Software to a
   new environment.

   "Author" refers to any designer, engineer, programmer, technical
   writer or other person who contributed to the Font Software.

   PERMISSION & CONDITIONS
   Permission is hereby granted, free of charge, to any person obtaining
   a copy of the Font Software, to use, study, copy, merge, embed, modify,
   redistribute, and sell modified and unmodified copies of the Font
   Software, subject to the following conditions:

   1) Neither the Font Software nor any of its individual components,
   in Original or Modified Versions, may be sold by itself.

   2) Original or Modified Versions of the Font Software may be bundled,
   redistributed and/or sold with any software, provided that each copy
   contains the above copyright notice and this license. These can be
   included either as stand-alone text files, human-readable headers or
   in the appropriate machine-readable metadata fields within text or
   binary files as long as those fields can be easily viewed by the user.

   3) No Modified Version of the Font Software may use the Reserved Font
   Name(s) unless explicit written permission is granted by the corresponding
   Copyright Holder. This restriction only applies to the primary font name as
   presented to the users.

   4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
   Software shall not be used to promote, endorse or advertise any
   Modified Version, except to acknowledge the contribution(s) of the
   Copyright Holder(s) and the Author(s) or with their explicit written
   permission.

   5) The Font Software, modified or unmodified, in part or in whole,
   must be distributed entirely under this license, and must not be
   distributed under any other license. The requirement for fonts to
   remain under this license does not apply to any document created
   using the Font Software.

   TERMINATION
   This license becomes null and void if any of the above conditions are
   not met.

   DISCLAIMER
   THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
   EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
   OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
   COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
   INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
   DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
   FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
   OTHER DEALINGS IN THE FONT SOFTWARE.
*/
