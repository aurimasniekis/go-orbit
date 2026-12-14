-- Icon style: how an entity's icon is drawn, next to its name in icon. A JSON
-- object {color, rotate, h_flip, v_flip} with default fields left out, so
-- the default style is {} (see docs/contracts/core-api.md, "Icon style").
ALTER TABLE views ADD COLUMN icon_style TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(icon_style));
ALTER TABLE view_folders ADD COLUMN icon_style TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(icon_style));
ALTER TABLE label_keys ADD COLUMN icon_style TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(icon_style));
ALTER TABLE people ADD COLUMN icon_style TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(icon_style));
