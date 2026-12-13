---
name: Worklyst
description: Sistema visual claro y sereno para organizar proyectos y tareas.
colors:
  primary-500: "#3B82F6"
  primary-600: "#2563EB"
  primary-700: "#1D4ED8"
  page: "#F9FAFB"
  canvas: "#F0F2F5"
  surface: "#FFFFFF"
  text: "#090D16"
  text-sub: "#64748B"
  border: "#E2E8F0"
  success: "#22C55E"
  danger: "#EF4444"
typography:
  display:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 700
  body:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
  label:
    fontFamily: "Plus Jakarta Sans, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
rounded:
  md: "6px"
  lg: "8px"
  xl: "12px"
  2xl: "16px"
  pill: "9999px"
spacing:
  md: "12px"
  lg: "16px"
  xl: "24px"
---

# Sistema de diseño: Worklyst

## Overview

**Norte creativo: «Espacio de trabajo claro».**

Worklyst organiza proyectos y tareas sin ruido visual. Jerarquía, estados y color informan; la decoración no compite con el trabajo.

**Rasgos:** claridad, calma y familiaridad.

## Colors

Azul confiable sobre neutros fríos.

### Primary
- Azul para acciones, enlaces, foco y progreso; tonos claros suavizan estados y tonos profundos indican hover.

### Neutral
- Neutros para fondos, superficies, texto y bordes; verde para éxito y rojo para errores o acciones destructivas.

## Typography

Plus Jakarta Sans para interfaz y JetBrains Mono para código. Títulos de 24 px, cuerpo de 14 px y etiquetas de 10–12 px.

## Layout
 
Mobile-first: lateral en escritorio, inferior en móvil. Contenido hasta 1280 px; listados y tablero ganan densidad en pantallas amplias.

Espaciado compacto (4–24 px), con más aire entre secciones. En Kanban, no estires columnas vacías para igualar la más alta.

## Elevation & Depth

Bordes para ordenar; sombras sutiles en tarjetas y mayores en menús y diálogos.

## Shapes

Esquinas de 6–8 px en controles, 12 px en tarjetas y 16 px en paneles; píldoras para filtros y estados.

## Components

### Botones
- **Principal:** azul; hover oscuro y pulsación comprimida. **Secundario:** blanco con borde.

### Campos
- Blanco, borde; esquinas de 8 px, foco azul y errores rojos.

### Tarjetas y contenedores
- Blanco, borde, esquinas de 12 px y elevación discreta al pasar el cursor.

### Etiquetas y estados
- Texto y fondo tintados según el significado; no dependas solo del color.

### Navegación
- Lateral blanca y estados activos azules; barra inferior en móvil.

### Diálogos
- Panel blanco, esquinas de 12 px y sombra elevada; cierre con Escape y retorno de foco.

## Do's and Don'ts

### Do:
- **Do:** reserva el azul para acciones y respeta `prefers-reduced-motion`.

### Don't:
- **Don't:** depender solo del color ni abusar de sombras.
