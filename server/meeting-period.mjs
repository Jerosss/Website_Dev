import { campusToday, fail, requireMeetingDate, shiftDate, weekday } from "./timetable-view.mjs";

export const historicalPeriod = `SELECT weekday,start_time,end_time,building,room,room_id FROM meeting_history
    WHERE meeting_id=? AND ? BETWEEN effective_from AND date(effective_until,'-1 day')`;

export function nextMeetingDate(meeting) {
    const today = campusToday();
    const first = meeting.effective_from>today ? meeting.effective_from : today;
    return shiftDate(first,(meeting.weekday-weekday(first)+7)%7);
}

export function meetingOnDate(current, date, historical) {
    if (!historical && date<current.effective_from) fail(400,"Choose a date when this weekly meeting was scheduled.");
    const meeting = historical ? {...current,...historical} : current;
    requireMeetingDate(meeting,date);
    return meeting;
}
