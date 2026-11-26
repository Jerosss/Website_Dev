CREATE TABLE campus_buildings (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    entrance TEXT NOT NULL,
    latitude REAL NOT NULL CHECK(latitude BETWEEN -90 AND 90),
    longitude REAL NOT NULL CHECK(longitude BETWEEN -180 AND 180),
    gate TEXT NOT NULL,
    gate_lat REAL NOT NULL CHECK(gate_lat BETWEEN -90 AND 90),
    gate_lng REAL NOT NULL CHECK(gate_lng BETWEEN -180 AND 180),
    approach TEXT NOT NULL,
    walking_verified INTEGER NOT NULL DEFAULT 0 CHECK(walking_verified IN (0,1)),
    version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE campus_rooms (
    id INTEGER PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES campus_buildings(id),
    label TEXT NOT NULL COLLATE NOCASE,
    floor TEXT NOT NULL,
    directions TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    UNIQUE(building_id,label)
) STRICT;
ALTER TABLE meetings ADD COLUMN room_id INTEGER REFERENCES campus_rooms(id);
ALTER TABLE meeting_changes ADD COLUMN room_id INTEGER REFERENCES campus_rooms(id);
ALTER TABLE makeup_meetings ADD COLUMN room_id INTEGER REFERENCES campus_rooms(id);
ALTER TABLE meeting_history ADD COLUMN room_id INTEGER REFERENCES campus_rooms(id);
DROP TRIGGER preserve_meeting_period;
CREATE TRIGGER preserve_meeting_period BEFORE UPDATE OF effective_from ON meetings
WHEN NEW.effective_from > OLD.effective_from BEGIN
    INSERT INTO meeting_history(meeting_id,effective_from,effective_until,weekday,start_time,end_time,building,room,room_id)
    VALUES(OLD.id,OLD.effective_from,NEW.effective_from,OLD.weekday,OLD.start_time,OLD.end_time,OLD.building,OLD.room,OLD.room_id);
END;
DROP VIEW meeting_periods;
CREATE VIEW meeting_periods AS
    SELECT id,offering_id,effective_from,NULL AS effective_until,weekday,start_time,end_time,building,room,room_id FROM meetings
    UNION ALL
    SELECT m.id,m.offering_id,h.effective_from,h.effective_until,h.weekday,h.start_time,h.end_time,h.building,h.room,h.room_id
    FROM meeting_history h JOIN meetings m ON m.id=h.meeting_id;
CREATE VIEW room_directory AS SELECT r.id,r.building_id,b.name building,r.label room,r.floor,r.directions,
    b.entrance,b.latitude,b.longitude,b.gate,b.gate_lat,b.gate_lng,b.approach,b.walking_verified,
    r.version room_version,b.version building_version
    FROM campus_rooms r JOIN campus_buildings b ON b.id=r.building_id;
