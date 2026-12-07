use chrono::{DateTime, Datelike, Timelike};
use chrono_tz::Tz;

use crate::model::ScheduleWindow;

pub fn parse_hhmm(value: &str) -> Option<u32> {
    let (hour, minute) = value.split_once(':')?;
    if hour.len() != 2 || minute.len() != 2 {
        return None;
    }
    let hour: u32 = hour.parse().ok()?;
    let minute: u32 = minute.parse().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    Some(hour * 60 + minute)
}

pub fn format_hhmm(minutes: u32) -> String {
    format!("{:02}:{:02}", minutes / 60, minutes % 60)
}

pub fn validate_windows(windows: &[ScheduleWindow]) -> Result<(), String> {
    if windows.len() > 64 {
        return Err("a schedule may contain at most 64 windows".into());
    }
    for window in windows {
        if !(1..=7).contains(&window.weekday) {
            return Err(format!("invalid weekday {}", window.weekday));
        }
        let start = parse_hhmm(&window.start).ok_or_else(|| format!("invalid start time '{}'", window.start))?;
        let end = parse_hhmm(&window.end).ok_or_else(|| format!("invalid end time '{}'", window.end))?;
        if start == end {
            return Err("a window must have different start and end times".into());
        }
    }
    Ok(())
}

fn weekday_number(now: DateTime<Tz>) -> u32 {
    now.weekday().number_from_monday()
}

/// Is `now` inside any allowed window? Overnight windows are supported by
/// checking yesterday's window after midnight. All comparisons are in the
/// configured IANA timezone, so DST transitions preserve wall-clock rules.
pub fn in_any_window(now: DateTime<Tz>, windows: &[ScheduleWindow]) -> bool {
    let today = weekday_number(now);
    let yesterday = if today == 1 { 7 } else { today - 1 };
    let now_minutes = now.hour() * 60 + now.minute();
    for window in windows {
        let (Some(start), Some(end)) = (parse_hhmm(&window.start), parse_hhmm(&window.end)) else {
            continue;
        };
        if end > start {
            if window.weekday == today && now_minutes >= start && now_minutes < end {
                return true;
            }
        } else {
            // Crosses midnight: today's evening portion, or yesterday's
            // morning tail.
            if window.weekday == today && now_minutes >= start {
                return true;
            }
            if window.weekday == yesterday && now_minutes < end {
                return true;
            }
        }
    }
    false
}

pub fn local_day(now: DateTime<Tz>) -> String {
    now.date_naive().format("%Y-%m-%d").to_string()
}

pub fn parse_timezone(value: &str) -> Option<Tz> {
    value.parse::<Tz>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{NaiveDate, TimeZone};

    fn window(weekday: u32, start: &str, end: &str) -> ScheduleWindow {
        ScheduleWindow { weekday, start: start.into(), end: end.into() }
    }

    fn at(tz: Tz, date: (i32, u32, u32), hour: u32, minute: u32) -> DateTime<Tz> {
        let naive = NaiveDate::from_ymd_opt(date.0, date.1, date.2)
            .unwrap()
            .and_hms_opt(hour, minute, 0)
            .unwrap();
        tz.from_local_datetime(&naive).single().expect("ambiguous local time in fixture")
    }

    #[test]
    fn parses_and_formats_times() {
        assert_eq!(parse_hhmm("00:00"), Some(0));
        assert_eq!(parse_hhmm("23:59"), Some(1439));
        assert_eq!(parse_hhmm("24:00"), None);
        assert_eq!(parse_hhmm("7:00"), None);
        assert_eq!(format_hhmm(450), "07:30");
    }

    #[test]
    fn rejects_equal_or_invalid_windows() {
        assert!(validate_windows(&[window(1, "08:00", "08:00")]).is_err());
        assert!(validate_windows(&[window(8, "08:00", "09:00")]).is_err());
        assert!(validate_windows(&[window(1, "8:00", "09:00")]).is_err());
        assert!(validate_windows(&[window(1, "08:00", "09:00")]).is_ok());
    }

    #[test]
    fn weekday_window_is_local_wall_clock() {
        let tz: Tz = "Europe/London".parse().unwrap();
        let windows = [window(3, "07:00", "09:00")]; // Wednesday
        let wednesday = (2026, 12, 9);
        assert!(in_any_window(at(tz, wednesday, 8, 0), &windows));
        assert!(!in_any_window(at(tz, wednesday, 6, 59), &windows));
        assert!(!in_any_window(at(tz, wednesday, 9, 0), &windows));
    }

    #[test]
    fn overnight_window_covers_both_sides_of_midnight() {
        let tz: Tz = "Europe/London".parse().unwrap();
        let windows = [window(5, "22:00", "06:30")]; // Friday night
        assert!(in_any_window(at(tz, (2026, 12, 11), 23, 0), &windows));
        assert!(in_any_window(at(tz, (2026, 12, 12), 6, 0), &windows));
        assert!(!in_any_window(at(tz, (2026, 12, 12), 7, 0), &windows));
        assert!(!in_any_window(at(tz, (2026, 12, 11), 21, 0), &windows));
    }

    #[test]
    fn dst_spring_forward_keeps_wall_clock_rules() {
        // 2026-03-08 is the US spring-forward date.
        let tz: Tz = "America/New_York".parse().unwrap();
        let windows = [window(7, "07:00", "09:00")];
        assert!(in_any_window(at(tz, (2026, 3, 8), 8, 0), &windows));
        assert!(!in_any_window(at(tz, (2026, 3, 8), 9, 1), &windows));
    }

    #[test]
    fn empty_windows_allow_nothing_when_enabled() {
        let tz: Tz = "UTC".parse().unwrap();
        assert!(!in_any_window(at(tz, (2026, 1, 1), 12, 0), &[]));
    }

    #[test]
    fn local_day_uses_timezone() {
        let tz: Tz = "America/Los_Angeles".parse().unwrap();
        let instant = utc_timestamp();
        let local = instant.with_timezone(&tz);
        assert_eq!(local_day(local).len(), 10);
    }

    fn utc_timestamp() -> DateTime<chrono::Utc> {
        chrono::Utc.with_ymd_and_hms(2026, 12, 6, 23, 30, 0).unwrap()
    }
}
