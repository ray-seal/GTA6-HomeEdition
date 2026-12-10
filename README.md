# GTA6 Home Edition

A playful, family-friendly household mission and life-sim PWA with an original Vice City-inspired map aesthetic and Pokémon Red-era pixel-art property view.

## Product direction

- A stylised city overview map, with a zoom interaction into a fictional household property.
- A customisable overhead property map: house, rooms, garden, driveway, garage, vehicles, paths and decorations.
- Household accounts powered by Neon Auth, with the ability to find/add other users and share a household.
- Family characters with configurable names, outfits and pixel-art appearance.
- Missions, recurring chores, school-run and timed objectives, XP, rewards and a playful wanted meter.
- Optional location-aware missions. Location sharing must be explicit, scoped to a mission and easy to disable. No background tracking by default.
- Morning focus mode that reduces distractions around departure times.

## MVP

1. Responsive app shell and Vice City-inspired visual system.
2. Sign up/sign in via Neon Auth (Managed Better Auth).
3. Create a household and invite/add members by username or invite code.
4. City map screen with fictional neighbourhood art; selecting the home zooms into the property.
5. Editable pixel-art property canvas with grid placement for garden, driveway, vehicles and rooms.
6. Character profiles and mission board.
7. Persist household, members, map layout, characters and missions in Postgres.

## Architecture

- Frontend: React + TypeScript + Vite (PWA-ready).
- Backend: Neon Postgres, accessed through a trusted server API.
- Identity: Neon Auth / Managed Better Auth.
- Map: custom pixel-art overview and property canvas first; real-world map/GPS integration later.
- Do not expose privileged database credentials in the browser.
- Enforce household membership and role checks server-side for every read/write.

## Development notes

This repository is the source of truth. Keep secrets in deployment environment variables, never commit them. Add schema changes as versioned migrations.