# ARKAB Premium Design System

## Direction
Premium Modern, Arabic-first RTL, designed for Al Managil with a confident forest-green and gold identity.

## Brand tokens
- Forest green: `#06432D`
- Deep green: `#043322`
- Gold: `#FFB600`
- Warm canvas: `#F8F7F2`
- Surface: `#FFFFFF`
- Muted surface: `#F1F5F0`
- Border: `#DCE5DC`

## Shared implementation
- Expo / React Native: `theme.js`
- Netlify admin shell: `admin/theme.css`
- Product decisions: Arabic RTL, clear hierarchy, generous spacing, restrained elevation, consistent radii.

## UX architecture
- Passenger: map-first home, route swap, progressive booking, vehicle choice, ranked offer comparison with fare deltas, live trip, rating.
- Captain: availability, request inbox, current-offer visibility and editing, trip progress, earnings and history.
- Captain: availability, request inbox, offer submission, trip progress, earnings and history.
- Admin: overview, captains, rides, vehicles, pricing and finance, support.

## Preservation contract
This phase does not alter Supabase tables, RLS, RPC signatures, auth flows, Realtime subscriptions, GPS tracking, push notification logic, or payment behavior. The admin portal remains a visual shell; do not display real user data or enable privileged actions until server-side admin authorization is implemented.
