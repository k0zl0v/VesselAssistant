/** Display settings in the rail (theme, UI scale) and the print action. */
export const en = {
  'display.theme_label': 'Theme',
  'display.theme.day': 'Day',
  'display.theme.night': 'Night',
  'display.theme.contrast': 'Contrast',
  'display.scale_label': 'Scale',
  'display.scale_down': 'Smaller (Ctrl −)',
  'display.scale_down_glyph': 'A−',
  'display.scale_up_glyph': 'A+',
  'display.scale_up': 'Larger (Ctrl +)',
  'display.scale_value': '{percent}\u00a0%',
  'display.print': 'Print',
} as const;

export const ru: { [K in keyof typeof en]: string } = {
  'display.theme_label': 'Тема',
  'display.theme.day': 'День',
  'display.theme.night': 'Ночь',
  'display.theme.contrast': 'Контраст',
  'display.scale_label': 'Масштаб',
  'display.scale_down': 'Мельче (Ctrl −)',
  'display.scale_down_glyph': 'А−',
  'display.scale_up_glyph': 'А+',
  'display.scale_up': 'Крупнее (Ctrl +)',
  'display.scale_value': '{percent}\u00a0%',
  'display.print': 'Печать',
};
