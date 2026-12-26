
import * as THREE from 'three/webgpu';

// Engraved designs of the artifact faces, drawn with the 2D canvas API and packed into two data textures.
//
// A tile is one cube face in normalized coordinates (a, b), with the "pole" corner (the cube vertex the face
// points to: top vertex for the crown faces, bottom vertex for the keel faces) at (1, 1).
// Every design is symmetric about the pole diagonal and crosses the tile edges only at EDGE_PORTS, which is
// what lets the channels run from one face to the next whatever the orientation of the neighbour.
//
// Atlas layout: crown tile on the left half, keel tile on the right half.
//   textureA: R = channel mask, G = channel halo, B = progress along the channel, A = height
//   textureB: R = orichalcum inlay mask
// The relief is shaded from the height, see artifact.js.

export const TILE_SIZE = 2048;

// Capstone cut, in tile coordinates. Has to match CAP_MIN in artifact.js.
export const CAP_CUT = 0.7;

const PROGRESS_RANGE = 1.3;
const CENTER = 0.5;
const BUS_OFFSET = 0.06;
const OUTER_RADIUS = 0.2;

const W_MAIN = 0.011;
const W_MID = 0.007;
const W_THIN = 0.0042;
const W_INLAY = 0.01;
const FILAMENT = 0.6;

// The layers are read back pixel by pixel: keeps them on the CPU.
const CONTEXT_OPTIONS = { willReadFrequently: true };

const DIRECTIONS = [ [ 1, 0 ], [ 1, 1 ], [ 0, 1 ], [ - 1, 1 ], [ - 1, 0 ], [ - 1, - 1 ], [ 0, - 1 ], [ 1, - 1 ] ];

export function createRandom( seed ) {

    let state = seed >>> 0;

    return () => {

        state = ( state + 0x6D2B79F5 ) | 0;
        let t = Math.imul( state ^ ( state >>> 15 ), 1 | state );
        t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t;

        return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

    };

}

function pathLength( points ) {

    let length = 0;
    for ( let i = 1; i < points.length; i ++ ) {

        length += Math.hypot( points[ i ][ 0 ] - points[ i - 1 ][ 0 ], points[ i ][ 1 ] - points[ i - 1 ][ 1 ] );

    }

    return length;

}

function polar( radius, degrees ) {

    const radians = degrees * Math.PI / 180;

    return [ CENTER + Math.cos( radians ) * radius, CENTER + Math.sin( radians ) * radius ];

}

function arc( radius, from, to ) {

    const steps = Math.max( 2, Math.ceil( Math.abs( to - from ) / 2 ) );
    const points = [];
    for ( let i = 0; i <= steps; i ++ ) points.push( polar( radius, from + ( to - from ) * i / steps ) );

    return points;

}

function circle( x, y, radius ) {

    const points = [];
    for ( let i = 0; i <= 48; i ++ ) {

        const angle = i / 48 * Math.PI * 2;
        points.push( [ x + Math.cos( angle ) * radius, y + Math.sin( angle ) * radius ] );

    }

    return points;

}

class Design {

    constructor() {

        this.channels = [];
        this.nodes = [];
        this.inlays = [];
        this.grooves = [];

    }

    // Light channel. Its progress starts at `start` and grows with the travelled length, unless `flat`.
    channel( points, width, start = 0, flat = false ) {

        this.channels.push( { points, width, start, flat } );

        return flat ? start : start + pathLength( points );

    }

    node( x, y, radius, progress ) {

        this.nodes.push( { x, y, radius, progress } );

    }

    inlay( points, width = W_INLAY ) {

        this.inlays.push( { points, width } );

    }

    groove( points, width ) {

        this.grooves.push( { points, width } );

    }

    // Adds `other`, optionally mirrored about the pole diagonal.
    absorb( other, mirrored = false ) {

        const map = mirrored ? ( points ) => points.map( ( [ x, y ] ) => [ y, x ] ) : ( points ) => points;

        for ( const channel of other.channels ) this.channels.push( { ...channel, points: map( channel.points ) } );
        for ( const inlay of other.inlays ) this.inlays.push( { ...inlay, points: map( inlay.points ) } );
        for ( const groove of other.grooves ) this.grooves.push( { ...groove, points: map( groove.points ) } );
        for ( const node of other.nodes ) this.nodes.push( mirrored ? { ...node, x: node.y, y: node.x } : node );

    }

}

// Motifs shared by both designs

function busStart( radius ) {

    return Math.sqrt( radius * radius - BUS_OFFSET * BUS_OFFSET );

}

// Three parallel channels from the central motif to each of the four edges.
function addBuses( design, innerRadius, flatStart ) {

    const sideStart = flatStart ? innerRadius : busStart( innerRadius );

    for ( const [ dx, dy ] of [ [ 1, 0 ], [ 0, 1 ], [ - 1, 0 ], [ 0, - 1 ] ] ) {

        for ( const offset of [ - BUS_OFFSET, 0, BUS_OFFSET ] ) {

            const from = offset === 0 ? innerRadius : sideStart;
            const ox = - dy * offset;
            const oy = dx * offset;

            design.channel( [
                [ CENTER + dx * from + ox, CENTER + dy * from + oy ],
                [ CENTER + dx * 0.5 + ox, CENTER + dy * 0.5 + oy ]
            ], offset === 0 ? W_MAIN : W_MID, innerRadius );

        }

    }

}

// Nested chamfered brackets linking two neighbouring buses around a corner: together they read as
// concentric rounded squares around the central motif.
function addBrackets( design, innerRadius, widths ) {

    const reaches = [ 0.26, 0.29, 0.32 ];
    const chamfers = [ 0.08, 0.0976, 0.1152 ];
    const midpoints = [];

    for ( const [ sx, sy ] of [ [ 1, - 1 ], [ 1, 1 ], [ - 1, 1 ], [ - 1, - 1 ] ] ) {

        for ( let k = 0; k < reaches.length; k ++ ) {

            const reach = reaches[ k ];
            const chamfer = chamfers[ k ];
            const start = innerRadius + reach - busStart( OUTER_RADIUS );

            design.channel( [
                [ CENTER + sx * reach, CENTER + sy * BUS_OFFSET ],
                [ CENTER + sx * reach, CENTER + sy * ( reach - chamfer ) ],
                [ CENTER + sx * ( reach - chamfer ), CENTER + sy * reach ],
                [ CENTER + sx * BUS_OFFSET, CENTER + sy * reach ]
            ], widths[ k ], start );

        }

        const outer = reaches[ 2 ] - chamfers[ 2 ] / 2;
        midpoints.push( { sx, sy, distance: outer * Math.SQRT2 } );

    }

    return midpoints;

}

// A ringed dot: the "eye" that closes a spine in a corner.
function addEye( design, x, y, progress, radius = 0.024 ) {

    design.channel( circle( x, y, radius ), W_MID, progress, true );
    design.node( x, y, radius * 0.4, progress + radius );

}

// Orichalcum frame, with gate posts on each side of the buses. Drawn for the half below the diagonal.
function addFrame( half ) {

    const m = 0.06;
    const c = 0.035;
    const post = 0.05;
    const gate = BUS_OFFSET + 0.04;
    const lo = CENTER - gate;
    const hi = CENTER + gate;

    half.inlay( [ [ hi, m + post ], [ hi, m ], [ 1 - m - c, m ], [ 1 - m, m + c ], [ 1 - m, lo ], [ 1 - m - post, lo ] ] );
    half.inlay( [ [ 1 - m - post, hi ], [ 1 - m, hi ], [ 1 - m, 1 - m - c ], [ 1 - m - c / 2, 1 - m - c / 2 ] ] );
    half.inlay( [ [ lo, m + post ], [ lo, m ], [ m + c, m ], [ m + c / 2, m + c / 2 ] ] );

}

// Greek key frieze: `units` square spirals standing on a rail.
function addMeander( design, origin, along, across, units, pitch = 0.011 ) {

    const at = ( u, v ) => [
        origin[ 0 ] + ( along[ 0 ] * u + across[ 0 ] * v ) * pitch,
        origin[ 1 ] + ( along[ 1 ] * u + across[ 1 ] * v ) * pitch
    ];

    design.inlay( [ at( 0, 0 ), at( units * 4 - 1, 0 ) ], pitch * 0.42 );

    for ( let i = 0; i < units; i ++ ) {

        const u = i * 4;
        design.inlay( [
            at( u, 0 ), at( u, 3 ), at( u + 3, 3 ), at( u + 3, 1 ), at( u + 1, 1 ), at( u + 1, 2 ), at( u + 2, 2 )
        ], pitch * 0.42 );

    }

}

// Invented script: each glyph is a few strokes on a 3 x 4 lattice.
function addGlyphs( design, rand, origin, along, across, count, size = 0.012, spacing = 0.042 ) {

    const strokes = [];
    for ( let x = 0; x < 3; x ++ ) {

        for ( let y = 0; y < 4; y ++ ) {

            if ( x < 2 ) strokes.push( [ x, y, x + 1, y ] );
            if ( y < 3 ) strokes.push( [ x, y, x, y + 1 ] );
            if ( x < 2 && y < 3 ) strokes.push( [ x, y, x + 1, y + 1 ], [ x + 1, y, x, y + 1 ] );

        }

    }

    for ( let i = 0; i < count; i ++ ) {

        const at = ( u, v ) => [
            origin[ 0 ] + along[ 0 ] * ( i * spacing + u * size ) + across[ 0 ] * v * size,
            origin[ 1 ] + along[ 1 ] * ( i * spacing + u * size ) + across[ 1 ] * v * size
        ];

        // A vertical stem keeps the glyphs looking like one alphabet.
        const stem = Math.floor( rand() * 3 );
        design.inlay( [ at( stem, 0 ), at( stem, 3 ) ], 0.0034 );

        const strokeCount = 2 + Math.floor( rand() * 3 );
        for ( let s = 0; s < strokeCount; s ++ ) {

            const [ x0, y0, x1, y1 ] = strokes[ Math.floor( rand() * strokes.length ) ];
            design.inlay( [ at( x0, y0 ), at( x1, y1 ) ], 0.0034 );

        }

    }

}

// Circuit traces grown on a lattice: each one leaves a bus, runs straight, turns by 45 degrees and ends on a pad.
function growCircuits( design, rand, isInside, seeds, pitch = 0.02 ) {

    const occupied = new Set();
    const diagonals = new Map();
    const key = ( i, j ) => i + ',' + j;

    for ( const seed of seeds ) occupied.add( key( Math.round( seed.x / pitch ), Math.round( seed.y / pitch ) ) );

    const canStep = ( i, j, direction ) => {

        const [ dx, dy ] = DIRECTIONS[ direction ];
        const ni = i + dx;
        const nj = j + dy;

        if ( occupied.has( key( ni, nj ) ) || ! isInside( ni * pitch, nj * pitch ) ) return false;

        if ( dx !== 0 && dy !== 0 ) {

            const cell = key( Math.min( i, ni ), Math.min( j, nj ) );
            const slope = dx * dy;
            if ( diagonals.has( cell ) && diagonals.get( cell ) !== slope ) return false;

        }

        return true;

    };

    for ( const seed of seeds ) {

        let i = Math.round( seed.x / pitch );
        let j = Math.round( seed.y / pitch );
        let direction = seed.direction;
        let straight = 0;

        const points = [ [ i * pitch, j * pitch ] ];
        const steps = 5 + Math.floor( rand() * 12 );

        for ( let step = 0; step < steps; step ++ ) {

            const turn = rand() < 0.5 ? 1 : 7;
            const wantsTurn = step > 0 && straight > 1 && rand() < 0.3;
            const candidates = wantsTurn
                ? [ ( direction + turn ) % 8, direction, ( direction + 8 - turn ) % 8 ]
                : [ direction, ( direction + turn ) % 8, ( direction + 8 - turn ) % 8 ];

            const next = candidates.find( ( candidate ) => canStep( i, j, candidate ) );
            if ( next === undefined ) break;

            const [ dx, dy ] = DIRECTIONS[ next ];
            if ( dx !== 0 && dy !== 0 ) diagonals.set( key( Math.min( i, i + dx ), Math.min( j, j + dy ) ), dx * dy );

            if ( next === direction && points.length > 1 ) {

                points.pop();
                straight ++;

            } else {

                straight = 0;

            }

            direction = next;
            i += dx;
            j += dy;
            occupied.add( key( i, j ) );
            points.push( [ i * pitch, j * pitch ] );

        }

        if ( points.length < 2 ) continue;

        const end = design.channel( points, W_THIN, seed.progress );
        const [ x, y ] = points[ points.length - 1 ];

        if ( rand() < 0.3 ) {

            design.channel( circle( x, y, 0.0085 ), 0.003, end, true );

        } else {

            design.node( x, y, 0.0068, end );

        }

    }

}

// Crown: the three faces around the top vertex. Concentric rings and a canal, after Plato's plan of the city,
// read on a dial of ticks.
function buildCrown( rand ) {

    const full = new Design();
    const half = new Design();

    full.node( CENTER, CENTER, 0.021, 0 );

    const rings = [
        { radius: 0.058, width: W_MAIN, gaps: [ 0 ], gapSize: 70 },
        { radius: 0.104, width: W_MID, gaps: [ 0, 120, 240 ], gapSize: 24 },
        { radius: 0.15, width: W_MAIN, gaps: [ 0, 110, 250 ], gapSize: 16 },
        { radius: OUTER_RADIUS, width: W_MAIN, gaps: [], gapSize: 0 }
    ];

    for ( const ring of rings ) {

        if ( ring.gaps.length === 0 ) {

            full.channel( arc( ring.radius, 0, 360 ), ring.width, ring.radius, true );
            continue;

        }

        // Gap angles are measured from the pole diagonal, so a symmetric list keeps the design symmetric.
        const gaps = ring.gaps.map( ( gap ) => 45 + gap ).sort( ( x, y ) => x - y );
        for ( let i = 0; i < gaps.length; i ++ ) {

            const from = gaps[ i ] + ring.gapSize / 2;
            const to = ( i + 1 < gaps.length ? gaps[ i + 1 ] : gaps[ 0 ] + 360 ) - ring.gapSize / 2;
            full.channel( arc( ring.radius, from, to ), ring.width, ring.radius, true );

        }

    }

    // The canal, from the citadel to the outer ring, away from the pole.
    full.channel( [ polar( 0.021, 225 ), polar( OUTER_RADIUS, 225 ) ], W_MAIN, 0.021 );

    // Dial ticks around the outer ring, left out where the buses and the spines pass.
    for ( let angle = 0; angle < 360; angle += 5 ) {

        const toCardinal = Math.abs( ( ( angle + 45 ) % 90 ) - 45 );
        const toDiagonal = Math.abs( ( angle % 90 ) - 45 );
        if ( toCardinal < 19 || toDiagonal < 3 ) continue;

        const long = angle % 15 === 0;
        full.channel( [ polar( 0.219, angle ), polar( long ? 0.243 : 0.234, angle ) ], 0.0034, 0.22, true );

    }

    addBuses( full, OUTER_RADIUS, false );
    const corners = addBrackets( full, OUTER_RADIUS, [ W_MID, W_THIN, W_MID ] );

    // Spines to the four corners, each closed by an eye.
    const eyeDistance = 0.345 * Math.SQRT2;
    for ( const { sx, sy, distance } of corners ) {

        const onPoleDiagonal = sx === sy;
        const from = onPoleDiagonal ? OUTER_RADIUS : distance;
        const eyeRadius = sx === 1 && sy === 1 ? 0.03 : 0.024;
        const unit = [ sx / Math.SQRT2, sy / Math.SQRT2 ];

        full.channel( [
            [ CENTER + unit[ 0 ] * from, CENTER + unit[ 1 ] * from ],
            [ CENTER + unit[ 0 ] * ( eyeDistance - eyeRadius ), CENTER + unit[ 1 ] * ( eyeDistance - eyeRadius ) ]
        ], onPoleDiagonal ? W_MAIN : W_THIN, from );

        addEye( full, CENTER + sx * 0.345, CENTER + sy * 0.345, eyeDistance, eyeRadius );

    }

    addFrame( half );
    addMeander( half, [ 0.636, 0.085 ], [ 1, 0 ], [ 0, 1 ], 5 );
    addMeander( half, [ 0.915, 0.636 ], [ 0, 1 ], [ - 1, 0 ], 5 );
    addGlyphs( half, rand, [ 0.2, 0.086 ], [ 1, 0 ], [ 0, 1 ], 5, 0.012, 0.04 );
    addGlyphs( half, rand, [ 0.914, 0.2 ], [ 0, 1 ], [ - 1, 0 ], 5, 0.012, 0.04 );

    // The capstone cut.
    full.groove( [ [ CAP_CUT, 1 ], [ CAP_CUT, CAP_CUT ], [ 1, CAP_CUT ] ], 0.0035 );

    full.absorb( half );
    full.absorb( half, true );

    return full;

}

// Keel: the three faces around the bottom vertex. Same skeleton, but the rings turn into octagons, the
// corners fill with circuitry and the pole diagonal becomes a nozzle pointing at the sea.
function buildKeel( rand ) {

    const full = new Design();
    const half = new Design();

    const octagon = ( radius ) => {

        const points = [];
        for ( let i = 0; i <= 8; i ++ ) points.push( polar( radius, 22.5 + i * 45 ) );

        return points;

    };

    const apothem = OUTER_RADIUS * Math.cos( Math.PI / 8 );

    full.node( CENTER, CENTER, 0.026, 0 );
    full.channel( octagon( 0.07 ), W_MAIN, 0.07, true );
    full.channel( octagon( 0.115 ), W_THIN, 0.115, true );
    full.channel( octagon( 0.158 ), W_MID, 0.158, true );
    full.channel( octagon( OUTER_RADIUS ), W_MAIN, apothem, true );

    // Spokes between the octagons.
    for ( let angle = 0; angle < 360; angle += 90 ) {

        full.channel( [ polar( 0.026, angle ), polar( 0.07 * Math.cos( Math.PI / 8 ), angle ) ], W_MID, 0.026 );
        full.channel( [ polar( 0.07 * Math.cos( Math.PI / 8 ), angle + 45 ), polar( apothem, angle + 45 ) ], W_THIN, 0.07 );

    }

    addBuses( full, apothem, true );

    // Nozzle: three channels converging on the pole.
    const d = ( distance, offset = 0 ) => [
        CENTER + ( distance - offset ) / Math.SQRT2,
        CENTER + ( distance + offset ) / Math.SQRT2
    ];

    full.channel( [ d( apothem ), d( 0.707 ) ], W_MAIN, apothem );
    for ( const offset of [ - 0.045, 0.045 ] ) {

        full.channel( [ d( 0.25, offset ), d( 0.5, offset ), d( 0.545 ) ], W_MID, 0.25 );
        full.node( ...d( 0.25, offset ), 0.0085, 0.25 );

    }

    // Spine and eye away from the pole.
    const eyeDistance = 0.345 * Math.SQRT2;
    full.channel( [ polar( apothem, 225 ), polar( eyeDistance - 0.024, 225 ) ], W_MID, apothem );
    addEye( full, CENTER - 0.345, CENTER - 0.345, eyeDistance );

    // Circuitry
    const outsideCore = ( x, y ) => Math.hypot( x - CENTER, y - CENTER ) > 0.245;
    const seeds = [];

    // Side corner, mirrored to the other side.
    for ( let k = 0; k < 8; k ++ ) {

        const offset = 0.62 + k * 0.04;
        if ( offset > 0.7 ) seeds.push( { x: offset, y: CENTER - BUS_OFFSET, direction: 6, progress: offset - CENTER } );
        if ( offset > 0.7 ) seeds.push( { x: CENTER + BUS_OFFSET, y: 1 - offset, direction: 0, progress: offset - CENTER } );

    }

    growCircuits( half, rand, ( x, y ) => x > 0.57 && x < 0.87 && y > 0.13 && y < 0.43 && outsideCore( x, y ), seeds );

    // Corner away from the pole: only the half below the diagonal.
    const awaySeeds = [];
    for ( let k = 0; k < 6; k ++ ) {

        const y = 0.3 - k * 0.04;
        awaySeeds.push( { x: CENTER - BUS_OFFSET, y, direction: 4, progress: CENTER - y } );

    }

    growCircuits( half, rand, ( x, y ) => x > 0.13 && x < 0.43 && y > 0.13 && x - y > 0.05 && outsideCore( x, y ) && Math.hypot( x - 0.155, y - 0.155 ) > 0.05, awaySeeds );

    // Pole corner: stays clear of the nozzle.
    const poleSeeds = [];
    for ( let k = 0; k < 5; k ++ ) {

        const x = 0.74 + k * 0.04;
        poleSeeds.push( { x, y: CENTER + BUS_OFFSET, direction: 2, progress: x - CENTER } );

    }

    growCircuits( half, rand, ( x, y ) => x < 0.87 && y > 0.57 && x - y > 0.1 && outsideCore( x, y ), poleSeeds );

    addFrame( half );
    addGlyphs( half, rand, [ 0.64, 0.086 ], [ 1, 0 ], [ 0, 1 ], 6 );
    addGlyphs( half, rand, [ 0.914, 0.64 ], [ 0, 1 ], [ - 1, 0 ], 5 );

    full.absorb( half );
    full.absorb( half, true );

    return full;

}

// Rasterization

function createCanvas( size ) {

    const canvas = document.createElement( 'canvas' );
    canvas.width = canvas.height = size;

    return canvas;

}

function trace( context, points, size ) {

    context.beginPath();
    for ( let i = 0; i < points.length; i ++ ) {

        const x = points[ i ][ 0 ] * size;
        const y = points[ i ][ 1 ] * size;
        if ( i === 0 ) context.moveTo( x, y ); else context.lineTo( x, y );

    }

}

function disc( context, node, size, grow = 0 ) {

    context.beginPath();
    context.arc( node.x * size, node.y * size, ( node.radius + grow ) * size, 0, Math.PI * 2 );
    context.fill();

}

function gray( value ) {

    const v = Math.round( THREE.MathUtils.clamp( value, 0, 1 ) * 255 );

    return `rgb(${ v },${ v },${ v })`;

}

function rasterize( design, size, rand ) {

    // Channel mask
    const mask = createCanvas( size );
    let context = mask.getContext( '2d', CONTEXT_OPTIONS );
    context.fillStyle = '#000';
    context.fillRect( 0, 0, size, size );
    context.strokeStyle = context.fillStyle = '#fff';
    context.lineJoin = 'round';
    context.lineCap = 'round';

    // The light is a filament at the bottom of its groove, narrower than the groove itself.
    for ( const channel of design.channels ) {

        context.lineWidth = channel.width * FILAMENT * size;
        trace( context, channel.points, size );
        context.stroke();

    }

    for ( const node of design.nodes ) disc( context, node, size, - node.radius * ( 1 - FILAMENT ) * 0.5 );

    // Halo: the light spilling on the walls of the grooves
    // Half resolution is plenty for something this blurry.
    const halo = createCanvas( size / 2 );
    context = halo.getContext( '2d', CONTEXT_OPTIONS );
    context.fillStyle = '#000';
    context.fillRect( 0, 0, size / 2, size / 2 );
    context.filter = `blur(${ size * 0.003 }px)`;
    context.drawImage( mask, 0, 0, size / 2, size / 2 );

    // Progress, drawn wider than the mask so that antialiasing never mixes it with the background
    const progress = createCanvas( size );
    context = progress.getContext( '2d', CONTEXT_OPTIONS );
    context.fillStyle = '#000';
    context.fillRect( 0, 0, size, size );
    context.lineJoin = 'round';
    context.lineCap = 'round';

    const byWidth = [ ...design.channels ].sort( ( x, y ) => x.width - y.width );
    for ( const channel of byWidth ) {

        context.lineWidth = ( channel.width + 0.008 ) * size;

        if ( channel.flat ) {

            context.strokeStyle = gray( channel.start / PROGRESS_RANGE );
            trace( context, channel.points, size );
            context.stroke();
            continue;

        }

        let travelled = channel.start;
        for ( let i = 1; i < channel.points.length; i ++ ) {

            const [ x0, y0 ] = channel.points[ i - 1 ];
            const [ x1, y1 ] = channel.points[ i ];
            const next = travelled + Math.hypot( x1 - x0, y1 - y0 );

            const gradient = context.createLinearGradient( x0 * size, y0 * size, x1 * size, y1 * size );
            gradient.addColorStop( 0, gray( travelled / PROGRESS_RANGE ) );
            gradient.addColorStop( 1, gray( next / PROGRESS_RANGE ) );
            context.strokeStyle = gradient;
            trace( context, [ channel.points[ i - 1 ], channel.points[ i ] ], size );
            context.stroke();

            travelled = next;

        }

    }

    for ( const node of design.nodes ) {

        context.fillStyle = gray( node.progress / PROGRESS_RANGE );
        disc( context, node, size, 0.004 );

    }

    // Inlay, kept in the alpha channel so that it can be stamped on the height map
    const inlay = createCanvas( size );
    context = inlay.getContext( '2d', CONTEXT_OPTIONS );
    context.strokeStyle = context.fillStyle = '#000';
    context.lineJoin = 'miter';
    context.lineCap = 'square';

    for ( const band of design.inlays ) {

        context.lineWidth = band.width * size;
        trace( context, band.points, size );
        context.stroke();

    }

    context.globalCompositeOperation = 'destination-out';
    context.lineJoin = 'round';
    context.lineCap = 'round';

    for ( const channel of design.channels ) {

        context.lineWidth = ( channel.width + 0.014 ) * size;
        trace( context, channel.points, size );
        context.stroke();

    }

    for ( const node of design.nodes ) disc( context, node, size, 0.007 );

    // Height: stone surface, with the channels carved deep and the inlays set slightly back
    const relief = createCanvas( size );
    context = relief.getContext( '2d', CONTEXT_OPTIONS );
    context.fillStyle = '#fff';
    context.fillRect( 0, 0, size, size );

    // Wear: pits and scratches
    context.fillStyle = '#000';
    for ( let i = 0; i < 900; i ++ ) {

        context.globalAlpha = 0.08 + rand() * 0.3;
        context.beginPath();
        context.arc( rand() * size, rand() * size, ( 0.0006 + rand() * rand() * 0.004 ) * size, 0, Math.PI * 2 );
        context.fill();

    }

    context.strokeStyle = '#000';
    context.lineCap = 'round';
    for ( let i = 0; i < 70; i ++ ) {

        const x = rand();
        const y = rand();
        const angle = rand() * Math.PI * 2;
        const length = 0.02 + rand() * 0.12;

        context.globalAlpha = 0.06 + rand() * 0.14;
        context.lineWidth = ( 0.0008 + rand() * 0.0012 ) * size;
        trace( context, [ [ x, y ], [ x + Math.cos( angle ) * length, y + Math.sin( angle ) * length ] ], size );
        context.stroke();

    }

    context.globalAlpha = 0.22;
    context.drawImage( inlay, 0, 0 );

    context.globalAlpha = 1;
    context.strokeStyle = context.fillStyle = '#161616';
    context.lineJoin = 'round';
    context.lineCap = 'round';

    for ( const channel of design.channels ) {

        context.lineWidth = ( channel.width + 0.0045 ) * size;
        trace( context, channel.points, size );
        context.stroke();

    }

    for ( const node of design.nodes ) disc( context, node, size, 0.0022 );

    context.strokeStyle = '#000';
    context.lineJoin = 'miter';
    for ( const groove of design.grooves ) {

        context.lineWidth = groove.width * size;
        trace( context, groove.points, size );
        context.stroke();

    }

    const height = createCanvas( size );
    context = height.getContext( '2d', CONTEXT_OPTIONS );
    context.fillStyle = '#fff';
    context.fillRect( 0, 0, size, size );
    context.filter = `blur(${ size * 0.0011 }px)`;
    context.drawImage( relief, 0, 0 );
    context.filter = 'none';

    // Worn edges
    const bevel = size * 0.007;
    const edges = [
        [ 0, 0, bevel, 0, 0, 0, bevel, size ],
        [ size, 0, size - bevel, 0, size - bevel, 0, bevel, size ],
        [ 0, 0, 0, bevel, 0, 0, size, bevel ],
        [ 0, size, 0, size - bevel, 0, size - bevel, size, bevel ]
    ];

    for ( const [ x0, y0, x1, y1, rx, ry, rw, rh ] of edges ) {

        const gradient = context.createLinearGradient( x0, y0, x1, y1 );
        gradient.addColorStop( 0, 'rgba(0,0,0,0.8)' );
        gradient.addColorStop( 1, 'rgba(0,0,0,0)' );
        context.fillStyle = gradient;
        context.fillRect( rx, ry, rw, rh );

    }

    return { mask, halo, progress, inlay, height };

}

function readPixels( canvas ) {

    return canvas.getContext( '2d', CONTEXT_OPTIONS ).getImageData( 0, 0, canvas.width, canvas.height ).data;

}

function packTile( layers, tileIndex, size, dataA, dataB ) {

    const mask = readPixels( layers.mask );
    const halo = readPixels( layers.halo );
    const progress = readPixels( layers.progress );
    const inlay = readPixels( layers.inlay );
    const height = readPixels( layers.height );

    const atlasWidth = size * 2;
    const halfSize = size / 2;

    for ( let y = 0; y < size; y ++ ) {

        const haloRow = ( y >> 1 ) * halfSize;

        let source = y * size * 4;
        let target = y * atlasWidth + tileIndex * size;

        for ( let x = 0; x < size; x ++, source += 4, target ++ ) {

            const targetA = target * 4;

            dataA[ targetA ] = mask[ source ];
            dataA[ targetA + 1 ] = halo[ ( haloRow + ( x >> 1 ) ) * 4 ];
            dataA[ targetA + 2 ] = progress[ source ];
            dataA[ targetA + 3 ] = height[ source ];

            dataB[ target ] = inlay[ source + 3 ];

        }

    }

}

function createDataTexture( data, width, height, format, anisotropy ) {

    const texture = new THREE.DataTexture( data, width, height, format, THREE.UnsignedByteType );
    texture.colorSpace = THREE.NoColorSpace;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;

    return texture;

}

export function createPatternTextures( { size = TILE_SIZE, seed = 9600, anisotropy = 8 } = {} ) {

    const rand = createRandom( seed );
    const tiles = [ buildCrown( rand ), buildKeel( rand ) ].map( ( design ) => rasterize( design, size, rand ) );

    const dataA = new Uint8Array( size * 2 * size * 4 );
    const dataB = new Uint8Array( size * 2 * size );
    tiles.forEach( ( layers, index ) => packTile( layers, index, size, dataA, dataB ) );

    return {
        textureA: createDataTexture( dataA, size * 2, size, THREE.RGBAFormat, anisotropy ),
        textureB: createDataTexture( dataB, size * 2, size, THREE.RedFormat, anisotropy ),
        tiles
    };

}
