/**
 * ARKAB Premium Design System
 * Single source of truth for the passenger app, captain app and admin portal.
 * Keep visual decisions here; screens should consume tokens rather than define new palettes.
 */
export const theme = {
  colors: {
    brand: '#06432D',
    brandDeep: '#043322',
    brandMid: '#246D52',
    brandTint: '#E4EFE8',
    brandSoftText: '#E3EDE7',
    accent: '#FFB600',
    accentPressed: '#E5A300',
    canvas: '#F8F7F2',
    surface: '#FFFFFF',
    surfaceMuted: '#F1F5F0',
    border: '#DCE5DC',
    ink: '#19251F',
    text: '#385246',
    textMuted: '#536B5D',
    white: '#FFFFFF',
    success: '#176B43',
    successSurface: '#DDF3E7',
    danger: '#9B2020',
    dangerSurface: '#FCE8E6',
    warning: '#805800',
    info: '#1565C0',
    destination: '#D84315',
    cargo: '#915319',
    disabled: '#B8C2BA'
  },
  spacing: { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 20, '2xl': 24, '3xl': 32, '4xl': 40, '5xl': 48 },
  radius: { sm: 8, md: 12, lg: 16, xl: 20, '2xl': 24, pill: 999 },
  typography: {
    display: { fontSize: 30, fontWeight: '800' },
    title: { fontSize: 22, fontWeight: '700' },
    heading: { fontSize: 18, fontWeight: '700' },
    body: { fontSize: 15, lineHeight: 23 },
    caption: { fontSize: 12, lineHeight: 17 }
  },
  elevation: {
    card: {
      shadowColor: '#102A1E',
      shadowOffset: { width: 0, height: 5 },
      shadowOpacity: 0.07,
      shadowRadius: 16,
      elevation: 3
    },
    floating: {
      shadowColor: '#102A1E',
      shadowOffset: { width: 0, height: 8 },
      shadowOpacity: 0.12,
      shadowRadius: 20,
      elevation: 6
    }
  }
};

export const layout = {
  screenPadding: theme.spacing.lg,
  sectionGap: theme.spacing.xl,
  cardPadding: theme.spacing.lg,
  cardRadius: theme.radius.xl,
  controlRadius: theme.radius.md,
  controlHeight: 52
};
