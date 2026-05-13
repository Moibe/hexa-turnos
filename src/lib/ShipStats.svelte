<script lang="ts">
  import type { Ship } from './ship';
  import { SHIP_CLASS_STATS } from './ship';

  let { ship }: { ship: Ship } = $props();

  const stats = $derived(SHIP_CLASS_STATS[ship.shipClass]);
  const fuelPct = $derived((ship.fuel / stats.fuelMax) * 100);
  const cargoFuelPct = $derived(
    stats.cargoFuelMax > 0 ? (ship.cargoFuel / stats.cargoFuelMax) * 100 : 0
  );
  const hpPct = $derived((ship.hp / stats.hpMax) * 100);

  const classLabel: Record<Ship['shipClass'], string> = {
    destroyer: 'Destructor',
    frigate: 'Fragata',
    corvette: 'Corbeta',
    cargo: 'Carguero',
    tanker: 'Petrolero',
    submarine: 'Submarino Tipo VII',
    submarineIx: 'Submarino Tipo IX',
  };
  // Fuel ticks down in fractional amounts (0.5, 0.3 per turn etc.) so raw
  // floats can read like "99.4999999". Round for display only — the
  // underlying ship.fuel keeps full precision.
  const fuelDisplay = $derived(Math.round(ship.fuel * 10) / 10);
  const cargoFuelDisplay = $derived(Math.round(ship.cargoFuel * 10) / 10);
</script>

<div class="stats-panel" role="status">
  <div class="stats-title">
    {ship.name}
    <span class="stats-subtitle">{classLabel[ship.shipClass]}</span>
  </div>

  <div class="stat-row">
    <span class="stat-label">{stats.cargoFuelMax > 0 ? 'Combustible propio' : 'Combustible'}</span>
    <span class="stat-value">{fuelDisplay}/{stats.fuelMax}</span>
  </div>
  <div class="stat-bar">
    <div class="stat-bar-fill fuel" style="width: {fuelPct}%"></div>
  </div>

  {#if stats.cargoFuelMax > 0}
    <div class="stat-row">
      <span class="stat-label">Combustible repartible</span>
      <span class="stat-value">{cargoFuelDisplay}/{stats.cargoFuelMax}</span>
    </div>
    <div class="stat-bar">
      <div class="stat-bar-fill cargo-fuel" style="width: {cargoFuelPct}%"></div>
    </div>
  {/if}

  <div class="stat-row">
    <span class="stat-label">Vida</span>
    <span class="stat-value">{ship.hp}/{stats.hpMax}</span>
  </div>
  <div class="stat-bar">
    <div class="stat-bar-fill hp" style="width: {hpPct}%"></div>
  </div>

  <div class="stat-row">
    <span class="stat-label">Pasiva</span>
    <span class="stat-value passive" class:on={ship.passiveActive}>
      {ship.passiveActive ? 'Activada' : 'Inactiva'}
    </span>
  </div>

  <div class="stat-row">
    <span class="stat-label">Cargas explosivas</span>
    <span class="stat-value">{ship.depthCharges}</span>
  </div>

  {#if stats.tonnageInitial > 0}
    <div class="stat-row">
      <span class="stat-label">Tonelaje</span>
      <span class="stat-value">{ship.tonnage.toLocaleString('es-MX')} t</span>
    </div>
  {/if}

  <div class="stat-row stat-row-meta">
    <span class="stat-label">Rango / Detección</span>
    <span class="stat-value">{stats.moveRange} / {stats.detectionRange}</span>
  </div>
</div>

<style>
  .stats-panel {
    position: fixed;
    top: 20px;
    left: 20px;
    z-index: 15;
    min-width: 240px;
    background: rgba(10, 20, 30, 0.88);
    border: 1px solid rgba(255, 215, 0, 0.6);
    border-radius: 8px;
    padding: 14px 16px;
    color: #ffd700;
    font: 600 13px/1.3 system-ui, sans-serif;
    backdrop-filter: blur(6px);
    -webkit-backdrop-filter: blur(6px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.4);
    pointer-events: none;
  }
  .stats-title {
    font-size: 14px;
    letter-spacing: 0.5px;
    margin-bottom: 12px;
    padding-bottom: 8px;
    border-bottom: 1px solid rgba(255, 215, 0, 0.3);
    display: flex;
    justify-content: space-between;
    align-items: baseline;
  }
  .stats-subtitle {
    font-size: 11px;
    color: rgba(255, 215, 0, 0.55);
    font-weight: 500;
    letter-spacing: 0;
  }
  .stat-row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    margin-top: 10px;
  }
  .stat-row:first-of-type {
    margin-top: 0;
  }
  .stat-row-meta {
    margin-top: 14px;
    padding-top: 8px;
    border-top: 1px solid rgba(255, 215, 0, 0.2);
    font-size: 12px;
    color: rgba(255, 215, 0, 0.7);
  }
  .stat-label {
    color: rgba(255, 215, 0, 0.75);
    font-weight: 500;
  }
  .stat-value {
    font-variant-numeric: tabular-nums;
  }
  .stat-bar {
    height: 6px;
    background: rgba(255, 215, 0, 0.15);
    border-radius: 3px;
    margin-top: 4px;
    overflow: hidden;
  }
  .stat-bar-fill {
    height: 100%;
    border-radius: 3px;
    transition: width 0.25s ease-out;
  }
  .stat-bar-fill.fuel {
    background: linear-gradient(90deg, #d4a017, #f5c542);
  }
  .stat-bar-fill.cargo-fuel {
    background: linear-gradient(90deg, #2e7a8a, #4fb0c4);
  }
  .stat-bar-fill.hp {
    background: linear-gradient(90deg, #c43838, #e85a5a);
  }
  .stat-value.passive {
    color: #888;
  }
  .stat-value.passive.on {
    color: #6bc46e;
  }
</style>
