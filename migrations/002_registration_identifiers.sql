ALTER TABLE users ADD COLUMN phone_number text UNIQUE;
ALTER TABLE users ADD COLUMN biduk_number text UNIQUE;

-- One normalized login identity always belongs to one account, including
-- collisions between a phone-like Biduk number and another account's phone.
CREATE TABLE user_login_identifiers (
  login_key text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX user_login_identifiers_user_idx ON user_login_identifiers(user_id);

INSERT INTO user_login_identifiers(login_key, user_id)
SELECT 'email:' || email, id FROM users;
