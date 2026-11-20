-- Create isolated databases for automated regression tests, load testing, and backup restore rehearsal
CREATE DATABASE dinkvision_test OWNER dinkvision;
CREATE DATABASE dinkvision_load OWNER dinkvision;
CREATE DATABASE dinkvision_restore_test OWNER dinkvision;
