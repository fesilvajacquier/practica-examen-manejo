# Práctica del examen de manejo · Vicente López

Simulador web (sin dependencias ni build) para practicar las tres pruebas del examen práctico de Vicente López con un Peugeot 208 automático:

1. Marcha atrás pegado al cordón
2. Slalom entre 5 conos separados 6 m (solo hacia adelante)
3. Estacionamiento en paralelo en el puesto 2

Pensado para celular: volante táctil, pedales con presión según dónde apoyes el dedo, selector P/R/N/D y cámara trasera al poner R. En compu: flechas, espacio y las teclas P R N D.

## Publicar en GitHub Pages

1. Subí `index.html`, `style.css` y `game.js` a la raíz de un repo.
2. En el repo: Settings → Pages → Build and deployment → Source: "Deploy from a branch", rama `main`, carpeta `/ (root)`.
3. Queda en `https://<usuario>.github.io/<repo>/`.

Para probarlo localmente: `python3 -m http.server` y abrir `http://localhost:8000`.

Medidas tomadas de fotos de Street View: conos del slalom cada 6 m y puesto de estacionamiento de 6 m entre vallas.
