// public/js/app.js
import { api } from './api.js';

async function loadHome() {
  const main = document.getElementById('mainContent');
  main.innerHTML = `<section class="hero container"><h1>Rap Zone</h1><p>منصة فناني الراب والهيب هوب</p></section><div class="container"><div class="grid grid-3" id="tracksGrid"></div></div>`;
  
  try {
    const { data } = await api('/tracks?limit=6&sort=top_plays');
    const grid = document.getElementById('tracksGrid');
    grid.innerHTML = data.items.map(t => `
      <div class="card">
        <div class="card-img-wrapper">
          <img src="${t.coverUrl || '/assets/placeholder.svg'}" class="card-img">
          <div class="card-play-overlay"><button class="card-play-btn"><i class="fas fa-play"></i></button></div>
        </div>
        <div class="card-body">
          <h4 class="card-title">${t.title}</h4>
          <p class="card-subtitle">${t.artist.stageName}</p>
        </div>
      </div>
    `).join('');
  } catch(e) { console.error(e); }
}

window.addEventListener('DOMContentLoaded', loadHome);
