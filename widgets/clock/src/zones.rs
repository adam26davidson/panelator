//! The clock's zone table (spec 216 AC-5). Generated: do not edit.
//!
//! tz database release: 2026f.
//! Regenerate with `cargo run -p clock-zonegen [zoneinfo directory]` (default
//! `/usr/share/zoneinfo`).
//!
//! 310 zones, 61 distinct rules. Zones of `zone1970.tab` left out, whose rule is not the
//! one their `TZif` data gives from 2027 to 2036 (3):
//! - `America/Havana`
//! - `Asia/Gaza`
//! - `Asia/Hebron`

use crate::zone::{Dst, Rule, Transition};

static R0: Rule = Rule { std: 0, dst: None };
static R1: Rule = Rule { std: 3600, dst: None };
static R2: Rule = Rule { std: 7200, dst: Some(Dst { offset: 10_800, start: Transition { month: 4, week: 5, weekday: 5, time: 0 }, end: Transition { month: 10, week: 5, weekday: 4, time: 86_400 } }) };
static R3: Rule = Rule { std: 3600, dst: Some(Dst { offset: 7200, start: Transition { month: 3, week: 5, weekday: 0, time: 7200 }, end: Transition { month: 10, week: 5, weekday: 0, time: 10_800 } }) };
static R4: Rule = Rule { std: 7200, dst: None };
static R5: Rule = Rule { std: 10_800, dst: None };
static R6: Rule = Rule { std: -36_000, dst: Some(Dst { offset: -32_400, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R7: Rule = Rule { std: -32_400, dst: Some(Dst { offset: -28_800, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R8: Rule = Rule { std: -10_800, dst: None };
static R9: Rule = Rule { std: -21_600, dst: None };
static R10: Rule = Rule { std: -14_400, dst: None };
static R11: Rule = Rule { std: -18_000, dst: None };
static R12: Rule = Rule { std: -25_200, dst: Some(Dst { offset: -21_600, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R13: Rule = Rule { std: -21_600, dst: Some(Dst { offset: -18_000, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R14: Rule = Rule { std: -25_200, dst: None };
static R15: Rule = Rule { std: -18_000, dst: Some(Dst { offset: -14_400, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R16: Rule = Rule { std: -14_400, dst: Some(Dst { offset: -10_800, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R17: Rule = Rule { std: -28_800, dst: Some(Dst { offset: -25_200, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R18: Rule = Rule { std: -10_800, dst: Some(Dst { offset: -7200, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R19: Rule = Rule { std: -7200, dst: None };
static R20: Rule = Rule { std: -7200, dst: Some(Dst { offset: -3600, start: Transition { month: 3, week: 5, weekday: 0, time: -3600 }, end: Transition { month: 10, week: 5, weekday: 0, time: 0 } }) };
static R21: Rule = Rule { std: -14_400, dst: Some(Dst { offset: -10_800, start: Transition { month: 9, week: 1, weekday: 6, time: 86_400 }, end: Transition { month: 4, week: 1, weekday: 6, time: 86_400 } }) };
static R22: Rule = Rule { std: -12_600, dst: Some(Dst { offset: -9000, start: Transition { month: 3, week: 2, weekday: 0, time: 7200 }, end: Transition { month: 11, week: 1, weekday: 0, time: 7200 } }) };
static R23: Rule = Rule { std: 28_800, dst: None };
static R24: Rule = Rule { std: 25_200, dst: None };
static R25: Rule = Rule { std: 36_000, dst: Some(Dst { offset: 39_600, start: Transition { month: 10, week: 1, weekday: 0, time: 7200 }, end: Transition { month: 4, week: 1, weekday: 0, time: 10_800 } }) };
static R26: Rule = Rule { std: 18_000, dst: None };
static R27: Rule = Rule { std: 0, dst: Some(Dst { offset: 7200, start: Transition { month: 3, week: 5, weekday: 0, time: 3600 }, end: Transition { month: 10, week: 5, weekday: 0, time: 10_800 } }) };
static R28: Rule = Rule { std: 43_200, dst: None };
static R29: Rule = Rule { std: 14_400, dst: None };
static R30: Rule = Rule { std: 7200, dst: Some(Dst { offset: 10_800, start: Transition { month: 3, week: 5, weekday: 0, time: 0 }, end: Transition { month: 10, week: 5, weekday: 0, time: 0 } }) };
static R31: Rule = Rule { std: 21_600, dst: None };
static R32: Rule = Rule { std: 32_400, dst: None };
static R33: Rule = Rule { std: 19_800, dst: None };
static R34: Rule = Rule { std: 7200, dst: Some(Dst { offset: 10_800, start: Transition { month: 3, week: 5, weekday: 0, time: 10_800 }, end: Transition { month: 10, week: 5, weekday: 0, time: 14_400 } }) };
static R35: Rule = Rule { std: 7200, dst: Some(Dst { offset: 10_800, start: Transition { month: 3, week: 4, weekday: 4, time: 93_600 }, end: Transition { month: 10, week: 5, weekday: 0, time: 7200 } }) };
static R36: Rule = Rule { std: 16_200, dst: None };
static R37: Rule = Rule { std: 20_700, dst: None };
static R38: Rule = Rule { std: 39_600, dst: None };
static R39: Rule = Rule { std: 12_600, dst: None };
static R40: Rule = Rule { std: 36_000, dst: None };
static R41: Rule = Rule { std: 23_400, dst: None };
static R42: Rule = Rule { std: -3600, dst: Some(Dst { offset: 0, start: Transition { month: 3, week: 5, weekday: 0, time: 0 }, end: Transition { month: 10, week: 5, weekday: 0, time: 3600 } }) };
static R43: Rule = Rule { std: 0, dst: Some(Dst { offset: 3600, start: Transition { month: 3, week: 5, weekday: 0, time: 3600 }, end: Transition { month: 10, week: 5, weekday: 0, time: 7200 } }) };
static R44: Rule = Rule { std: -3600, dst: None };
static R45: Rule = Rule { std: 34_200, dst: Some(Dst { offset: 37_800, start: Transition { month: 10, week: 1, weekday: 0, time: 7200 }, end: Transition { month: 4, week: 1, weekday: 0, time: 10_800 } }) };
static R46: Rule = Rule { std: 34_200, dst: None };
static R47: Rule = Rule { std: 31_500, dst: None };
static R48: Rule = Rule { std: 37_800, dst: Some(Dst { offset: 39_600, start: Transition { month: 10, week: 1, weekday: 0, time: 7200 }, end: Transition { month: 4, week: 1, weekday: 0, time: 7200 } }) };
static R49: Rule = Rule { std: 3600, dst: Some(Dst { offset: 0, start: Transition { month: 10, week: 5, weekday: 0, time: 7200 }, end: Transition { month: 3, week: 5, weekday: 0, time: 3600 } }) };
static R50: Rule = Rule { std: 46_800, dst: None };
static R51: Rule = Rule { std: 43_200, dst: Some(Dst { offset: 46_800, start: Transition { month: 9, week: 5, weekday: 0, time: 7200 }, end: Transition { month: 4, week: 1, weekday: 0, time: 10_800 } }) };
static R52: Rule = Rule { std: 45_900, dst: Some(Dst { offset: 49_500, start: Transition { month: 9, week: 5, weekday: 0, time: 9900 }, end: Transition { month: 4, week: 1, weekday: 0, time: 13_500 } }) };
static R53: Rule = Rule { std: -21_600, dst: Some(Dst { offset: -18_000, start: Transition { month: 9, week: 1, weekday: 6, time: 79_200 }, end: Transition { month: 4, week: 1, weekday: 6, time: 79_200 } }) };
static R54: Rule = Rule { std: -32_400, dst: None };
static R55: Rule = Rule { std: -36_000, dst: None };
static R56: Rule = Rule { std: 50_400, dst: None };
static R57: Rule = Rule { std: -34_200, dst: None };
static R58: Rule = Rule { std: -39_600, dst: None };
static R59: Rule = Rule { std: 39_600, dst: Some(Dst { offset: 43_200, start: Transition { month: 10, week: 1, weekday: 0, time: 7200 }, end: Transition { month: 4, week: 1, weekday: 0, time: 10_800 } }) };
static R60: Rule = Rule { std: -28_800, dst: None };

/// The zones, by name in ascending byte order, with their rules.
pub static ZONES: [(&str, &Rule); 310] = [
    ("Africa/Abidjan", &R0),
    ("Africa/Algiers", &R1),
    ("Africa/Bissau", &R0),
    ("Africa/Cairo", &R2),
    ("Africa/Casablanca", &R0),
    ("Africa/Ceuta", &R3),
    ("Africa/El_Aaiun", &R0),
    ("Africa/Johannesburg", &R4),
    ("Africa/Juba", &R4),
    ("Africa/Khartoum", &R4),
    ("Africa/Lagos", &R1),
    ("Africa/Maputo", &R4),
    ("Africa/Monrovia", &R0),
    ("Africa/Nairobi", &R5),
    ("Africa/Ndjamena", &R1),
    ("Africa/Sao_Tome", &R0),
    ("Africa/Tripoli", &R4),
    ("Africa/Tunis", &R1),
    ("Africa/Windhoek", &R4),
    ("America/Adak", &R6),
    ("America/Anchorage", &R7),
    ("America/Araguaina", &R8),
    ("America/Argentina/Buenos_Aires", &R8),
    ("America/Argentina/Catamarca", &R8),
    ("America/Argentina/Cordoba", &R8),
    ("America/Argentina/Jujuy", &R8),
    ("America/Argentina/La_Rioja", &R8),
    ("America/Argentina/Mendoza", &R8),
    ("America/Argentina/Rio_Gallegos", &R8),
    ("America/Argentina/Salta", &R8),
    ("America/Argentina/San_Juan", &R8),
    ("America/Argentina/San_Luis", &R8),
    ("America/Argentina/Tucuman", &R8),
    ("America/Argentina/Ushuaia", &R8),
    ("America/Asuncion", &R8),
    ("America/Bahia", &R8),
    ("America/Bahia_Banderas", &R9),
    ("America/Barbados", &R10),
    ("America/Belem", &R8),
    ("America/Belize", &R9),
    ("America/Boa_Vista", &R10),
    ("America/Bogota", &R11),
    ("America/Boise", &R12),
    ("America/Cambridge_Bay", &R12),
    ("America/Campo_Grande", &R10),
    ("America/Cancun", &R11),
    ("America/Caracas", &R10),
    ("America/Cayenne", &R8),
    ("America/Chicago", &R13),
    ("America/Chihuahua", &R9),
    ("America/Ciudad_Juarez", &R12),
    ("America/Costa_Rica", &R9),
    ("America/Coyhaique", &R8),
    ("America/Cuiaba", &R10),
    ("America/Danmarkshavn", &R0),
    ("America/Dawson", &R14),
    ("America/Dawson_Creek", &R14),
    ("America/Denver", &R12),
    ("America/Detroit", &R15),
    ("America/Edmonton", &R9),
    ("America/Eirunepe", &R11),
    ("America/El_Salvador", &R9),
    ("America/Fort_Nelson", &R14),
    ("America/Fortaleza", &R8),
    ("America/Glace_Bay", &R16),
    ("America/Goose_Bay", &R16),
    ("America/Grand_Turk", &R15),
    ("America/Guatemala", &R9),
    ("America/Guayaquil", &R11),
    ("America/Guyana", &R10),
    ("America/Halifax", &R16),
    ("America/Hermosillo", &R14),
    ("America/Indiana/Indianapolis", &R15),
    ("America/Indiana/Knox", &R13),
    ("America/Indiana/Marengo", &R15),
    ("America/Indiana/Petersburg", &R15),
    ("America/Indiana/Tell_City", &R13),
    ("America/Indiana/Vevay", &R15),
    ("America/Indiana/Vincennes", &R15),
    ("America/Indiana/Winamac", &R15),
    ("America/Inuvik", &R9),
    ("America/Iqaluit", &R15),
    ("America/Jamaica", &R11),
    ("America/Juneau", &R7),
    ("America/Kentucky/Louisville", &R15),
    ("America/Kentucky/Monticello", &R15),
    ("America/La_Paz", &R10),
    ("America/Lima", &R11),
    ("America/Los_Angeles", &R17),
    ("America/Maceio", &R8),
    ("America/Managua", &R9),
    ("America/Manaus", &R10),
    ("America/Martinique", &R10),
    ("America/Matamoros", &R13),
    ("America/Mazatlan", &R14),
    ("America/Menominee", &R13),
    ("America/Merida", &R9),
    ("America/Metlakatla", &R7),
    ("America/Mexico_City", &R9),
    ("America/Miquelon", &R18),
    ("America/Moncton", &R16),
    ("America/Monterrey", &R9),
    ("America/Montevideo", &R8),
    ("America/New_York", &R15),
    ("America/Nome", &R7),
    ("America/Noronha", &R19),
    ("America/North_Dakota/Beulah", &R13),
    ("America/North_Dakota/Center", &R13),
    ("America/North_Dakota/New_Salem", &R13),
    ("America/Nuuk", &R20),
    ("America/Ojinaga", &R13),
    ("America/Panama", &R11),
    ("America/Paramaribo", &R8),
    ("America/Phoenix", &R14),
    ("America/Port-au-Prince", &R15),
    ("America/Porto_Velho", &R10),
    ("America/Puerto_Rico", &R10),
    ("America/Punta_Arenas", &R8),
    ("America/Rankin_Inlet", &R13),
    ("America/Recife", &R8),
    ("America/Regina", &R9),
    ("America/Resolute", &R13),
    ("America/Rio_Branco", &R11),
    ("America/Santarem", &R8),
    ("America/Santiago", &R21),
    ("America/Santo_Domingo", &R10),
    ("America/Sao_Paulo", &R8),
    ("America/Scoresbysund", &R20),
    ("America/Sitka", &R7),
    ("America/St_Johns", &R22),
    ("America/Swift_Current", &R9),
    ("America/Tegucigalpa", &R9),
    ("America/Thule", &R16),
    ("America/Tijuana", &R17),
    ("America/Toronto", &R15),
    ("America/Vancouver", &R14),
    ("America/Whitehorse", &R14),
    ("America/Winnipeg", &R11),
    ("America/Yakutat", &R7),
    ("Antarctica/Casey", &R23),
    ("Antarctica/Davis", &R24),
    ("Antarctica/Macquarie", &R25),
    ("Antarctica/Mawson", &R26),
    ("Antarctica/Palmer", &R8),
    ("Antarctica/Rothera", &R8),
    ("Antarctica/Troll", &R27),
    ("Antarctica/Vostok", &R26),
    ("Asia/Almaty", &R26),
    ("Asia/Amman", &R5),
    ("Asia/Anadyr", &R28),
    ("Asia/Aqtau", &R26),
    ("Asia/Aqtobe", &R26),
    ("Asia/Ashgabat", &R26),
    ("Asia/Atyrau", &R26),
    ("Asia/Baghdad", &R5),
    ("Asia/Baku", &R29),
    ("Asia/Bangkok", &R24),
    ("Asia/Barnaul", &R24),
    ("Asia/Beirut", &R30),
    ("Asia/Bishkek", &R31),
    ("Asia/Chita", &R32),
    ("Asia/Colombo", &R33),
    ("Asia/Damascus", &R5),
    ("Asia/Dhaka", &R31),
    ("Asia/Dili", &R32),
    ("Asia/Dubai", &R29),
    ("Asia/Dushanbe", &R26),
    ("Asia/Famagusta", &R34),
    ("Asia/Ho_Chi_Minh", &R24),
    ("Asia/Hong_Kong", &R23),
    ("Asia/Hovd", &R24),
    ("Asia/Irkutsk", &R23),
    ("Asia/Jakarta", &R24),
    ("Asia/Jayapura", &R32),
    ("Asia/Jerusalem", &R35),
    ("Asia/Kabul", &R36),
    ("Asia/Kamchatka", &R28),
    ("Asia/Karachi", &R26),
    ("Asia/Kathmandu", &R37),
    ("Asia/Khandyga", &R32),
    ("Asia/Kolkata", &R33),
    ("Asia/Krasnoyarsk", &R24),
    ("Asia/Kuching", &R23),
    ("Asia/Macau", &R23),
    ("Asia/Magadan", &R38),
    ("Asia/Makassar", &R23),
    ("Asia/Manila", &R23),
    ("Asia/Nicosia", &R34),
    ("Asia/Novokuznetsk", &R24),
    ("Asia/Novosibirsk", &R24),
    ("Asia/Omsk", &R31),
    ("Asia/Oral", &R26),
    ("Asia/Pontianak", &R24),
    ("Asia/Pyongyang", &R32),
    ("Asia/Qatar", &R5),
    ("Asia/Qostanay", &R26),
    ("Asia/Qyzylorda", &R26),
    ("Asia/Riyadh", &R5),
    ("Asia/Sakhalin", &R38),
    ("Asia/Samarkand", &R26),
    ("Asia/Seoul", &R32),
    ("Asia/Shanghai", &R23),
    ("Asia/Singapore", &R23),
    ("Asia/Srednekolymsk", &R38),
    ("Asia/Taipei", &R23),
    ("Asia/Tashkent", &R26),
    ("Asia/Tbilisi", &R29),
    ("Asia/Tehran", &R39),
    ("Asia/Thimphu", &R31),
    ("Asia/Tokyo", &R32),
    ("Asia/Tomsk", &R24),
    ("Asia/Ulaanbaatar", &R23),
    ("Asia/Urumqi", &R31),
    ("Asia/Ust-Nera", &R40),
    ("Asia/Vladivostok", &R40),
    ("Asia/Yakutsk", &R32),
    ("Asia/Yangon", &R41),
    ("Asia/Yekaterinburg", &R26),
    ("Asia/Yerevan", &R29),
    ("Atlantic/Azores", &R42),
    ("Atlantic/Bermuda", &R16),
    ("Atlantic/Canary", &R43),
    ("Atlantic/Cape_Verde", &R44),
    ("Atlantic/Faroe", &R43),
    ("Atlantic/Madeira", &R43),
    ("Atlantic/South_Georgia", &R19),
    ("Atlantic/Stanley", &R8),
    ("Australia/Adelaide", &R45),
    ("Australia/Brisbane", &R40),
    ("Australia/Broken_Hill", &R45),
    ("Australia/Darwin", &R46),
    ("Australia/Eucla", &R47),
    ("Australia/Hobart", &R25),
    ("Australia/Lindeman", &R40),
    ("Australia/Lord_Howe", &R48),
    ("Australia/Melbourne", &R25),
    ("Australia/Perth", &R23),
    ("Australia/Sydney", &R25),
    ("Europe/Andorra", &R3),
    ("Europe/Astrakhan", &R29),
    ("Europe/Athens", &R34),
    ("Europe/Belgrade", &R3),
    ("Europe/Berlin", &R3),
    ("Europe/Brussels", &R3),
    ("Europe/Bucharest", &R34),
    ("Europe/Budapest", &R3),
    ("Europe/Chisinau", &R34),
    ("Europe/Dublin", &R49),
    ("Europe/Gibraltar", &R3),
    ("Europe/Helsinki", &R34),
    ("Europe/Istanbul", &R5),
    ("Europe/Kaliningrad", &R4),
    ("Europe/Kirov", &R5),
    ("Europe/Kyiv", &R34),
    ("Europe/Lisbon", &R43),
    ("Europe/London", &R43),
    ("Europe/Madrid", &R3),
    ("Europe/Malta", &R3),
    ("Europe/Minsk", &R5),
    ("Europe/Moscow", &R5),
    ("Europe/Paris", &R3),
    ("Europe/Prague", &R3),
    ("Europe/Riga", &R34),
    ("Europe/Rome", &R3),
    ("Europe/Samara", &R29),
    ("Europe/Saratov", &R29),
    ("Europe/Simferopol", &R5),
    ("Europe/Sofia", &R34),
    ("Europe/Tallinn", &R34),
    ("Europe/Tirane", &R3),
    ("Europe/Ulyanovsk", &R29),
    ("Europe/Vienna", &R3),
    ("Europe/Vilnius", &R34),
    ("Europe/Volgograd", &R5),
    ("Europe/Warsaw", &R3),
    ("Europe/Zurich", &R3),
    ("Indian/Chagos", &R31),
    ("Indian/Maldives", &R26),
    ("Indian/Mauritius", &R29),
    ("Pacific/Apia", &R50),
    ("Pacific/Auckland", &R51),
    ("Pacific/Bougainville", &R38),
    ("Pacific/Chatham", &R52),
    ("Pacific/Easter", &R53),
    ("Pacific/Efate", &R38),
    ("Pacific/Fakaofo", &R50),
    ("Pacific/Fiji", &R28),
    ("Pacific/Galapagos", &R9),
    ("Pacific/Gambier", &R54),
    ("Pacific/Guadalcanal", &R38),
    ("Pacific/Guam", &R40),
    ("Pacific/Honolulu", &R55),
    ("Pacific/Kanton", &R50),
    ("Pacific/Kiritimati", &R56),
    ("Pacific/Kosrae", &R38),
    ("Pacific/Kwajalein", &R28),
    ("Pacific/Marquesas", &R57),
    ("Pacific/Nauru", &R28),
    ("Pacific/Niue", &R58),
    ("Pacific/Norfolk", &R59),
    ("Pacific/Noumea", &R38),
    ("Pacific/Pago_Pago", &R58),
    ("Pacific/Palau", &R32),
    ("Pacific/Pitcairn", &R60),
    ("Pacific/Port_Moresby", &R40),
    ("Pacific/Rarotonga", &R55),
    ("Pacific/Tahiti", &R55),
    ("Pacific/Tarawa", &R28),
    ("Pacific/Tongatapu", &R50),
    ("UTC", &R0),
];

/// The index in [`ZONES`] of the zone `name`, when the table has it.
#[must_use]
pub fn index(name: &str) -> Option<usize> {
    ZONES
        .binary_search_by(|(n, _)| n.as_bytes().cmp(name.as_bytes()))
        .ok()
}

/// The rule of the zone `name`, when the table has it.
#[must_use]
pub fn find(name: &str) -> Option<&'static Rule> {
    index(name).map(|i| ZONES[i].1)
}
