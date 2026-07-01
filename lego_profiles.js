'use strict';

// OrcaSlicer / Flash Studio (Orca-Flashforge) slicer settings for LEGO-compatible AD5X prints.
// Values from LEGO_Print_Guide_AD5X.md. Validate key names via: node inspect_3mf.js <flash-project.3mf>
// Array values are per-extruder (single extruder = 1-element array).

const BASE_LEGO = {
  // Layer & quality — critical for stud dimensional accuracy
  layer_height: 0.1,
  initial_layer_print_height: 0.2,   // key may be "first_layer_height" in older Orca builds
  line_width: 0.4,
  initial_layer_line_width: 0.4,

  // Walls & strength — 4 walls × 0.4mm = 1.6mm = exact LEGO wall thickness
  wall_loops: 4,
  top_shell_layers: 5,
  bottom_shell_layers: 5,
  sparse_infill_density: '40%',
  sparse_infill_pattern: 'grid',

  // Speed
  outer_wall_speed: 25,
  inner_wall_speed: 40,
  initial_layer_speed: 20,
  top_surface_speed: 40,
  travel_speed: 200,

  // Quality
  seam_position: 'back',
  enable_support: false,
  brim_type: 'no_brim',
  brim_width: 0,
};

const PROFILES = {
  ABS: {
    ...BASE_LEGO,
    filament_type: ['ABS'],
    nozzle_temperature: [245],
    nozzle_temperature_initial_layer: [245],
    // AD5X engineering/high-temp plate for ABS
    eng_plate_temp: [105],
    hot_plate_temp: [110],
    cool_plate_temp: [0],
    textured_plate_temp: [105],
    fan_max_speed: [0],      // cooling fan OFF for ABS (warping prevention)
    fan_min_speed: [0],
    slow_down_for_cooling: [false],
    // ABS needs brim for small pieces
    brim_type: 'outer_brim',
    brim_width: 4,
  },

  PETG: {
    ...BASE_LEGO,
    filament_type: ['PETG'],
    nozzle_temperature: [235],
    nozzle_temperature_initial_layer: [235],
    eng_plate_temp: [80],
    hot_plate_temp: [85],
    cool_plate_temp: [0],
    textured_plate_temp: [80],
    fan_max_speed: [50],
    fan_min_speed: [20],
    slow_down_for_cooling: [true],
  },

  PLA: {
    ...BASE_LEGO,
    filament_type: ['PLA'],
    nozzle_temperature: [210],
    nozzle_temperature_initial_layer: [215],
    cool_plate_temp: [55],
    eng_plate_temp: [60],
    hot_plate_temp: [60],
    textured_plate_temp: [55],
    fan_max_speed: [100],
    fan_min_speed: [70],
    slow_down_for_cooling: [true],
  },
};

const MATERIALS = ['ABS', 'PETG', 'PLA'];

module.exports = { PROFILES, MATERIALS };
