
import * as THREE from 'three/webgpu';
import { attribute, clamp, dot, exp, float, fract, hash, length, min, mix, mx_fractal_noise_float, mx_worley_noise_float, normalMap, normalView, positionLocal, positionViewDirection, pow, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';

import { CAP_CUT } from './pattern.js';
import { createErosion } from './erosion.js';

// The fragment: a cube of dark stone standing on a vertex, carved with light channels and inlaid with
// orichalcum. Its top corner, the capstone, is cut loose and periodically lifts, turns by a third of a
// turn around the cube diagonal and settles back: the three crown faces share one design, so the channels
// line up again in every resting position.

const HALF = 5;
const CAP_MIN = ( CAP_CUT * 2 - 1 ) * HALF;
const DIAGONAL = new THREE.Vector3( 1, 1, 1 ).normalize();
const UP = new THREE.Vector3( 0, 1, 0 );

const CYCLE = 18;
const PULSES = 3.2;
const RELIEF = 11;
const CRACK_RELIEF = 1.6;

// Size of a quad of the faces, and distance at which the normal of the worn surface is probed.
const GRID = 0.1;
const NORMAL_STEP = 0.04;

// Atlas of the baked weathering: one cell per face of the cube, and one shared by the three faces of the
// capstone cut. Every cell keeps a gutter, filled at bake time, so that filtering never reaches a neighbour.
const BAKE_COLUMNS = 4;
const BAKE_ROWS = 2;
const BAKE_CELL = 1024;
const BAKE_GUTTER = 16;

function bakeSlot( axis, sign, inner ) {

    if ( inner ) {

        return {
            x: ( 2 + ( axis % 2 ) * 0.5 ) / BAKE_COLUMNS,
            y: ( 1 + Math.floor( axis / 2 ) * 0.5 ) / BAKE_ROWS,
            size: 0.5,
            from: CAP_MIN,
            to: HALF
        };

    }

    const cell = axis + ( sign > 0 ? 0 : 3 );

    return {
        x: ( cell % BAKE_COLUMNS ) / BAKE_COLUMNS,
        y: Math.floor( cell / BAKE_COLUMNS ) / BAKE_ROWS,
        size: 1,
        from: - HALF,
        to: HALF
    };

}

// Atlas coordinates of a point of a face, given by its two free coordinates in cube space.
function bakeUV( slot, c1, c2, target ) {

    const gutter = BAKE_GUTTER / BAKE_CELL;
    const span = slot.size - gutter * 2;

    target.x = slot.x + ( gutter + ( c1 - slot.from ) / ( slot.to - slot.from ) * span ) / BAKE_COLUMNS;
    target.y = slot.y + ( gutter + ( c2 - slot.from ) / ( slot.to - slot.from ) * span ) / BAKE_ROWS;

    return target;

}

// Builds axis-aligned rectangles in cube space, tessellated finely enough to carry the erosion. `axis` is
// the fixed coordinate; the two others follow in cyclic order, which is what makes the design invariant
// under the capstone rotation. Texture coordinates are those of the pristine cube.
function createFaces( rects, erosion ) {

    const positions = [];
    const normals = [];
    const uvs = [];
    const weatherUVs = [];
    const bakeUVs = [];
    const inners = [];
    const damages = [];
    const indices = [];

    const point = { x: 0, y: 0, z: 0, damage: 0 };
    const atlas = { x: 0, y: 0 };
    const origin = new THREE.Vector3();
    const tangent1 = new THREE.Vector3();
    const tangent2 = new THREE.Vector3();
    const probe = [ 0, 0, 0 ];

    for ( const { axis, sign, at, from, to, inner = false } of rects ) {

        const axis1 = ( axis + 1 ) % 3;
        const axis2 = ( axis + 2 ) % 3;
        const count1 = Math.round( ( to[ 0 ] - from[ 0 ] ) / GRID );
        const count2 = Math.round( ( to[ 1 ] - from[ 1 ] ) / GRID );
        const base = positions.length / 3;
        const slot = bakeSlot( axis, sign, inner );

        for ( let j = 0; j <= count2; j ++ ) {

            for ( let i = 0; i <= count1; i ++ ) {

                const c1 = from[ 0 ] + ( to[ 0 ] - from[ 0 ] ) * i / count1;
                const c2 = from[ 1 ] + ( to[ 1 ] - from[ 1 ] ) * j / count2;

                probe[ axis ] = at;
                probe[ axis1 ] = c1;
                probe[ axis2 ] = c2;
                erosion.erode( probe[ 0 ], probe[ 1 ], probe[ 2 ], point );
                origin.set( point.x, point.y, point.z );
                positions.push( point.x, point.y, point.z );
                damages.push( point.damage );

                // Normal of the worn surface, from two neighbours taken towards the inside of the face.
                const step1 = c1 + NORMAL_STEP > HALF ? - NORMAL_STEP : NORMAL_STEP;
                const step2 = c2 + NORMAL_STEP > HALF ? - NORMAL_STEP : NORMAL_STEP;

                probe[ axis1 ] = c1 + step1;
                erosion.erode( probe[ 0 ], probe[ 1 ], probe[ 2 ], point );
                tangent1.set( point.x, point.y, point.z ).sub( origin ).multiplyScalar( Math.sign( step1 ) );

                probe[ axis1 ] = c1;
                probe[ axis2 ] = c2 + step2;
                erosion.erode( probe[ 0 ], probe[ 1 ], probe[ 2 ], point );
                tangent2.set( point.x, point.y, point.z ).sub( origin ).multiplyScalar( Math.sign( step2 ) );

                tangent1.cross( tangent2 ).normalize().multiplyScalar( sign );
                normals.push( tangent1.x, tangent1.y, tangent1.z );

                if ( inner ) {

                    uvs.push( 0, 0 );
                    weatherUVs.push( c1 / 3.4 + axis * 0.31, c2 / 3.4 + axis * 0.17 );

                } else {

                    // Crown tile on the left of the atlas, keel tile on the right, pole corner at (1, 1) in both.
                    const a = ( sign > 0 ? c1 + HALF : HALF - c1 ) / ( HALF * 2 );
                    const b = ( sign > 0 ? c2 + HALF : HALF - c2 ) / ( HALF * 2 );
                    uvs.push( ( ( sign > 0 ? 0 : 1 ) + a ) / 2, b );
                    weatherUVs.push( c1 / 10 + axis * 0.37 + ( sign > 0 ? 0 : 0.5 ), c2 / 10 + axis * 0.61 );

                }

                bakeUV( slot, c1, c2, atlas );
                bakeUVs.push( atlas.x, atlas.y );

                inners.push( inner ? 1 : 0 );

            }

        }

        for ( let j = 0; j < count2; j ++ ) {

            for ( let i = 0; i < count1; i ++ ) {

                const v0 = base + j * ( count1 + 1 ) + i;
                const v1 = v0 + 1;
                const v2 = v1 + count1 + 1;
                const v3 = v0 + count1 + 1;

                if ( sign > 0 ) {

                    indices.push( v0, v1, v2, v0, v2, v3 );

                } else {

                    indices.push( v0, v2, v1, v0, v3, v2 );

                }

            }

        }

    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute( 'position', new THREE.Float32BufferAttribute( positions, 3 ) );
    geometry.setAttribute( 'normal', new THREE.Float32BufferAttribute( normals, 3 ) );
    geometry.setAttribute( 'uv', new THREE.Float32BufferAttribute( uvs, 2 ) );
    geometry.setAttribute( 'uvW', new THREE.Float32BufferAttribute( weatherUVs, 2 ) );
    geometry.setAttribute( 'uvBake', new THREE.Float32BufferAttribute( bakeUVs, 2 ) );
    geometry.setAttribute( 'inner', new THREE.Float32BufferAttribute( inners, 1 ) );
    geometry.setAttribute( 'damage', new THREE.Float32BufferAttribute( damages, 1 ) );
    geometry.setIndex( indices );

    return geometry;

}

function createGeometries() {

    const body = [];
    const capstone = [];

    for ( let axis = 0; axis < 3; axis ++ ) {

        // Crown face, minus the capstone corner
        body.push( { axis, sign: 1, at: HALF, from: [ - HALF, - HALF ], to: [ CAP_MIN, CAP_MIN ] } );
        body.push( { axis, sign: 1, at: HALF, from: [ CAP_MIN, - HALF ], to: [ HALF, CAP_MIN ] } );
        body.push( { axis, sign: 1, at: HALF, from: [ - HALF, CAP_MIN ], to: [ CAP_MIN, HALF ] } );

        // Keel face
        body.push( { axis, sign: - 1, at: - HALF, from: [ - HALF, - HALF ], to: [ HALF, HALF ] } );

        // Notch left by the capstone
        body.push( { axis, sign: 1, at: CAP_MIN, from: [ CAP_MIN, CAP_MIN ], to: [ HALF, HALF ], inner: true } );

        capstone.push( { axis, sign: 1, at: HALF, from: [ CAP_MIN, CAP_MIN ], to: [ HALF, HALF ] } );
        capstone.push( { axis, sign: - 1, at: CAP_MIN, from: [ CAP_MIN, CAP_MIN ], to: [ HALF, HALF ], inner: true } );

    }

    const erosion = createErosion( HALF );

    return { body: createFaces( body, erosion ), capstone: createFaces( capstone, erosion ) };

}

// One quad per cell of the atlas, gutter included: the pristine face, extended past its edges.
function createBakeQuads() {

    const positions = [];
    const bakeUVs = [];
    const indices = [];

    const cells = [];

    for ( let axis = 0; axis < 3; axis ++ ) {

        cells.push( { axis, at: HALF, slot: bakeSlot( axis, 1, false ) } );
        cells.push( { axis, at: - HALF, slot: bakeSlot( axis, - 1, false ) } );
        cells.push( { axis, at: CAP_MIN, slot: bakeSlot( axis, 1, true ) } );

    }

    // Nothing reads the two cells left over, but the smallest mipmaps average them with the others.
    cells.push( { axis: 0, at: - HALF, slot: { ...bakeSlot( 3, 1, true ), from: - HALF, to: HALF } } );
    cells.push( { axis: 1, at: - HALF, slot: { ...bakeSlot( 4, - 1, false ) } } );

    for ( const { axis, at, slot } of cells ) {

        const margin = ( slot.to - slot.from ) * BAKE_GUTTER / ( slot.size * BAKE_CELL - BAKE_GUTTER * 2 );
        const low = slot.from - margin;
        const high = slot.to + margin;
        const base = positions.length / 3;

        for ( const [ c1, c2, u, v ] of [ [ low, low, 0, 0 ], [ high, low, 1, 0 ], [ high, high, 1, 1 ], [ low, high, 0, 1 ] ] ) {

            const position = [ 0, 0, 0 ];
            position[ axis ] = at;
            position[ ( axis + 1 ) % 3 ] = c1;
            position[ ( axis + 2 ) % 3 ] = c2;
            positions.push( ...position );

            bakeUVs.push( slot.x + u * slot.size / BAKE_COLUMNS, slot.y + v * slot.size / BAKE_ROWS );

        }

        indices.push( base, base + 1, base + 2, base, base + 2, base + 3 );

    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute( 'position', new THREE.Float32BufferAttribute( positions, 3 ) );
    geometry.setAttribute( 'uvBake', new THREE.Float32BufferAttribute( bakeUVs, 2 ) );
    geometry.setIndex( indices );

    return geometry;

}

// Weathering of the stone: noise in cube space, so that it runs unbroken across the edges and the capstone
// cut. None of it moves, and evaluating it for every pixel of every frame was most of the cost of the cube:
// it is rendered once into two textures instead, by drawing the faces unfolded in the atlas.
function createWeathering( geometries ) {

    const altitude = dot( positionLocal, vec3( DIAGONAL.x, DIAGONAL.y, DIAGONAL.z ) ).div( HALF * Math.sqrt( 3 ) );

    const stain = mx_fractal_noise_float( positionLocal.mul( 0.3 ), 4, 2, 0.55 ).mul( 0.5 ).add( 0.5 ).clamp();
    const grain = mx_fractal_noise_float( positionLocal.mul( 3.1 ), 3, 2.2, 0.5 ).mul( 0.5 ).add( 0.5 ).clamp();
    const erosion = mx_fractal_noise_float( positionLocal.mul( 0.75 ).add( 21.4 ), 3, 2, 0.5 );

    // The sea is never far: shells cling to the keel, salt crusts the rest.
    const crust = smoothstep( 0.05, 0.5, mx_fractal_noise_float( positionLocal.mul( 1.1 ).add( 11.9 ), 3, 2, 0.5 ) ).mul( grain.mul( 0.6 ).add( 0.4 ) );
    const shells = smoothstep( 0.16, 0.08, mx_worley_noise_float( positionLocal.mul( 2.1 ) ) )
        .mul( smoothstep( 0.1, 0.4, mx_fractal_noise_float( positionLocal.mul( 0.8 ).add( 63.1 ), 2, 2, 0.5 ) ) )
        .mul( smoothstep( 0.1, - 0.7, altitude.add( erosion.mul( 0.5 ) ) ) );

    // Orichalcum: part of it has fallen out of its bed, the rest is turning green.
    const fallen = smoothstep( 0.05, 0.3, erosion );
    const verdigris = smoothstep( - 0.15, 0.3, mx_fractal_noise_float( positionLocal.mul( 1.6 ).add( 40.2 ), 3, 2, 0.5 ) );

    // Age of the channels: whole regions of the network are dead, and their borders are failing.
    const vitality = mx_fractal_noise_float( positionLocal.mul( 0.38 ).add( 7.3 ), 2, 2, 0.5 );
    const alive = smoothstep( - 0.12, 0, vitality );
    const failing = smoothstep( 0.14, 0, vitality );

    // The fine layers get the full resolution, the broad ones half of it.
    const layers = [
        { scale: 1, node: vec4( grain, shells, crust, verdigris ) },
        { scale: 0.5, node: vec4( stain, fallen, alive, failing ) }
    ];

    for ( const layer of layers ) {

        layer.target = new THREE.RenderTarget( BAKE_COLUMNS * BAKE_CELL * layer.scale, BAKE_ROWS * BAKE_CELL * layer.scale, { depthBuffer: false } );

        const map = layer.target.texture;
        map.colorSpace = THREE.NoColorSpace;
        map.generateMipmaps = true;
        map.minFilter = THREE.LinearMipmapLinearFilter;
        map.magFilter = THREE.LinearFilter;
        map.anisotropy = 8;

    }

    function bake( renderer ) {

        const quads = createBakeQuads();
        const scene = new THREE.Scene();
        const camera = new THREE.OrthographicCamera( - 1, 1, 1, - 1, 0, 1 );

        // The quads fill the gutters, then the worn faces cover them with the noise of their own surface.
        const meshes = [ quads, geometries.body, geometries.capstone ].map( ( geometry, index ) => {

            const mesh = new THREE.Mesh( geometry );
            mesh.frustumCulled = false;
            mesh.renderOrder = index;
            scene.add( mesh );

            return mesh;

        } );

        const previous = renderer.getRenderTarget();

        for ( const layer of layers ) {

            const material = new THREE.MeshBasicNodeMaterial( {
                side: THREE.DoubleSide,
                depthTest: false,
                depthWrite: false,
                blending: THREE.NoBlending
            } );
            // Unfolds the faces in the atlas. Rows run downwards in a render target.
            material.vertexNode = vec4( attribute( 'uvBake', 'vec2' ).mul( vec2( 2, - 2 ) ).add( vec2( - 1, 1 ) ), 0, 1 );
            material.fragmentNode = layer.node;

            for ( const mesh of meshes ) mesh.material = material;

            renderer.setRenderTarget( layer.target );
            renderer.render( scene, camera );

            material.dispose();

        }

        renderer.setRenderTarget( previous );
        quads.dispose();

    }

    return { fine: layers[ 0 ].target.texture, broad: layers[ 1 ].target.texture, bake };

}

function createMaterial( patterns, crackTexture, technoTexture, uniforms, weathering ) {

    const material = new THREE.MeshStandardNodeMaterial();

    const inner = attribute( 'inner', 'float' );
    const outer = inner.oneMinus();
    const weatherUV = attribute( 'uvW', 'vec2' );

    // Chips have lost the carved skin of the cube: no channel, no inlay, no relief there.
    const chipped = attribute( 'damage', 'float' ).mul( outer );
    const intact = chipped.oneMinus().mul( outer );

    const sampleA = texture( patterns.textureA, uv() );

    const mask = sampleA.r.mul( intact );
    const halo = sampleA.g.mul( intact );
    const progress = sampleA.b;
    const height = mix( float( 1 ), sampleA.a, intact );

    const altitude = dot( positionLocal, vec3( DIAGONAL.x, DIAGONAL.y, DIAGONAL.z ) ).div( HALF * Math.sqrt( 3 ) );

    // Stone: the baked weathering.

    const bakedUV = attribute( 'uvBake', 'vec2' );
    const fine = texture( weathering.fine, bakedUV );
    const broad = texture( weathering.broad, bakedUV );

    const grain = fine.r;
    const shells = fine.g;
    const crust = fine.b;
    const verdigris = fine.a;
    const stain = broad.r;
    const fallen = broad.g;
    const alive = broad.b;
    const failing = broad.a;

    const crackUV = weatherUV.mul( 1.7 );
    const crack = mix( texture( crackTexture, crackUV ).r, float( 1 ), inner );

    // The keel stays damp and green.
    const damp = smoothstep( 0, - 1, altitude );

    const rock = mix( vec3( 0.09, 0.1, 0.105 ), vec3( 0.27, 0.275, 0.26 ), stain )
        .mul( grain.mul( 0.5 ).add( 0.75 ) )
        .mul( mix( float( 0.35 ), float( 1 ), crack ) )
        .mul( mix( vec3( 1 ), vec3( 0.5, 0.72, 0.58 ), damp.mul( 0.7 ) ) );
    const stone = mix(
        mix( rock, vec3( 0.42, 0.4, 0.35 ), crust.mul( 0.55 ) ),
        vec3( 0.5, 0.48, 0.42 ),
        shells.mul( 0.8 )
    );
    const brokenStone = vec3( 0.21, 0.2, 0.185 ).mul( grain.mul( 0.7 ).add( 0.65 ) ).mul( mix( float( 0.5 ), float( 1 ), crack ) );

    const inlay = texture( patterns.textureB, uv() ).r.mul( intact ).mul( fallen.oneMinus() );
    const orichalcum = mix(
        mix( vec3( 0.45, 0.2, 0.08 ), vec3( 1, 0.58, 0.28 ), grain ),
        vec3( 0.12, 0.36, 0.31 ).mul( grain.mul( 0.7 ).add( 0.6 ) ),
        verdigris.mul( 0.85 )
    );

    const cavity = smoothstep( 0.15, 0.9, height ).mul( 0.75 ).add( 0.25 );

    // The cut faces stay dark, so that only their circuitry shows.
    material.colorNode = mix( mix( stone, brokenStone, chipped.mul( 0.9 ) ), orichalcum, inlay )
        .mul( cavity )
        .mul( mix( float( 1 ), float( 0.25 ), inner ) );
    material.roughnessNode = mix(
        mix( float( 0.8 ), float( 0.5 ), stain )
            .add( crack.oneMinus().mul( 0.2 ) )
            .add( crust.mul( 0.15 ) )
            .sub( damp.mul( 0.3 ) )
            .add( chipped.mul( 0.3 ) )
            .clamp( 0.2, 1 ),
        mix( grain.mul( 0.25 ).add( 0.3 ), float( 0.85 ), verdigris ),
        inlay
    );
    material.metalnessNode = mix( float( 0.05 ), mix( float( 1 ), float( 0.2 ), verdigris ), inlay );

    // Relief: slope of the height map, one texel apart, plus the cracks of the stone. The crack texture
    // runs with the cube axes, which the keel tile mirrors.
    const texelX = vec2( 1 / patterns.textureA.image.width, 0 );
    const texelY = vec2( 0, 1 / patterns.textureA.image.height );
    const heightAt = ( offset ) => texture( patterns.textureA, uv().add( offset ) ).a;
    const carving = vec2(
        heightAt( texelX.negate() ).sub( heightAt( texelX ) ),
        heightAt( texelY.negate() ).sub( heightAt( texelY ) )
    ).mul( RELIEF * 0.5 ).mul( intact );

    const crackTexel = 1.5 / 256;
    const crackAt = ( x, y ) => texture( crackTexture, crackUV.add( vec2( x, y ) ) ).r;
    const mirrored = step( 0.5, uv().x ).mul( - 2 ).add( 1 );
    const fissures = vec2(
        crackAt( - crackTexel, 0 ).sub( crackAt( crackTexel, 0 ) ),
        crackAt( 0, - crackTexel ).sub( crackAt( 0, crackTexel ) )
    ).mul( CRACK_RELIEF ).mul( mirrored ).mul( outer );

    material.normalNode = normalMap( vec3( carving.add( fissures ), 1 ).normalize().mul( 0.5 ).add( 0.5 ) );

    // Channels: pulses run along the progress stored in the design, and a wave sweeps the cube from the
    // keel vertex to the capstone at the start of every cycle.

    const onCapstone = step( CAP_MIN - 0.01, min( positionLocal.x, min( positionLocal.y, positionLocal.z ) ) );

    const phase = fract( uniforms.time.mul( uniforms.flowSpeed ).sub( progress.mul( PULSES ) ) );
    const pulse = pow( phase.oneMinus(), 5 );

    const sweepDistance = altitude.sub( uniforms.sweep ).div( 0.15 );
    const sweep = exp( sweepDistance.mul( sweepDistance ).negate() ).mul( uniforms.sweepStrength );

    // A second, slower train of pulses breaks the regular beat of the first.
    const swellPhase = fract( uniforms.time.mul( uniforms.flowSpeed ).mul( 0.31 ).sub( progress.mul( PULSES * 0.4 ) ).add( 0.37 ) );
    const swell = pow( swellPhase.oneMinus(), 3 );

    // Age: the light stutters on the borders of the dead regions.
    const stutterSeed = uniforms.time.mul( 9 ).floor().add( positionLocal.mul( 0.5 ).floor().dot( vec3( 13, 57, 113 ) ) );
    const stutter = mix( float( 1 ), step( 0.45, hash( stutterSeed ) ).mul( 0.85 ).add( 0.15 ), failing );
    const life = alive.mul( stutter );

    const level = uniforms.idle
        .add( pulse )
        .add( swell.mul( 0.35 ) )
        .mul( life )
        .add( sweep.mul( 1.2 ).mul( life.mul( 0.9 ).add( 0.1 ) ) )
        .add( onCapstone.mul( uniforms.gap ).mul( 0.6 ) );
    const heat = clamp( pulse.mul( 0.6 ).add( sweep ).add( onCapstone.mul( uniforms.gap ).mul( 0.4 ) ), 0, 1 );

    const channelLight = mix( uniforms.glowColor, uniforms.hotColor, heat )
        .mul( mask.add( halo.mul( 0.18 ) ) )
        .mul( level );

    // Cut faces: the machine inside the stone, brighter while the capstone is away.

    const circuitry = texture( technoTexture, weatherUV ).r;
    const depth = pow( circuitry, 3 );
    const innerLight = mix( uniforms.glowColor, uniforms.hotColor, depth.mul( uniforms.gap ).mul( 0.6 ) )
        .mul( depth.mul( 0.2 ).add( 0.01 ) )
        .mul( uniforms.gap.mul( 0.9 ).add( 0.4 ) )
        .mul( inner );

    material.emissiveNode = channelLight.add( innerLight ).mul( uniforms.intensity );

    return material;

}

// The tether: a column of light between the sea and the keel vertex, with pulses climbing towards the cube.
function createBeam( uniforms ) {

    const height = 30;
    const group = new THREE.Group();

    for ( const [ radius, strength ] of [ [ 0.07, 1 ], [ 0.55, 0.1 ] ] ) {

        const geometry = new THREE.CylinderGeometry( radius, radius * 1.6, height, 24, 1, true );
        geometry.translate( 0, - height / 2, 0 );

        const material = new THREE.MeshStandardNodeMaterial( {
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending
        } );
        material.lights = false;

        const facing = pow( dot( normalView, positionViewDirection ).abs(), 2.5 );
        const phase = fract( uniforms.time.mul( 0.9 ).sub( uv().y.mul( 14 ) ) );
        const pulse = pow( phase.oneMinus(), 3 ).mul( smoothstep( 0, 0.12, phase ) );

        material.colorNode = vec3( 0 );
        material.emissiveNode = mix( uniforms.glowColor, uniforms.hotColor, pulse.mul( 0.6 ) )
            .mul( facing )
            .mul( pulse.mul( 0.9 ).add( 0.3 ) )
            .mul( uniforms.beam )
            .mul( uniforms.intensity )
            .mul( strength );

        // Drawn after the water, which three sorts with the transparent objects.
        const mesh = new THREE.Mesh( geometry, material );
        mesh.renderOrder = 1;
        group.add( mesh );

    }

    return group;

}

// The glow of the tether on the water.
function createWaterGlow( uniforms ) {

    const material = new THREE.MeshStandardNodeMaterial( {
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending
    } );
    material.lights = false;

    const falloff = pow( length( uv().sub( 0.5 ) ).mul( 2 ).oneMinus().clamp(), 3 );

    material.colorNode = vec3( 0 );
    material.emissiveNode = uniforms.glowColor.mul( falloff ).mul( uniforms.beam ).mul( uniforms.intensity ).mul( 0.12 );

    const mesh = new THREE.Mesh( new THREE.PlaneGeometry( 16, 16 ), material );
    mesh.rotation.x = - Math.PI / 2;
    mesh.position.y = 0.05;
    mesh.renderOrder = 1;

    return mesh;

}

function ramp( value, from, to ) {

    const x = THREE.MathUtils.clamp( ( value - from ) / ( to - from ), 0, 1 );

    return x * x * x * ( x * ( x * 6 - 15 ) + 10 );

}

export function createArtifact( { patterns, crackTexture, technoTexture } ) {

    const uniforms = {
        time: uniform( 0 ),
        intensity: uniform( 5 ),
        idle: uniform( 0.06 ),
        flowSpeed: uniform( 0.36 ),
        sweep: uniform( - 2 ),
        sweepStrength: uniform( 0 ),
        gap: uniform( 0 ),
        beam: uniform( 0.3 ),
        glowColor: uniform( new THREE.Color( 0x1fb5d0 ) ),
        hotColor: uniform( new THREE.Color( 0xcff5ea ) )
    };

    const geometries = createGeometries();
    const weathering = createWeathering( geometries );
    const material = createMaterial( patterns, crackTexture, technoTexture, uniforms, weathering );

    const body = new THREE.Mesh( geometries.body, material );
    const capstone = new THREE.Mesh( geometries.capstone, material );

    // Stands the cube on its keel vertex.
    const tilt = new THREE.Group();
    tilt.quaternion.setFromUnitVectors( DIAGONAL, UP );
    tilt.add( body, capstone );

    const beam = createBeam( uniforms );
    beam.position.y = - HALF * Math.sqrt( 3 );

    // What floats, as opposed to what stays on the water.
    const floater = new THREE.Group();
    floater.add( tilt, beam );

    const root = new THREE.Group();
    root.add( floater, createWaterGlow( uniforms ) );

    const settings = {
        altitude: 11.5,
        spin: 0.06
    };

    function update( time ) {

        uniforms.time.value = time;

        const turns = Math.floor( time / CYCLE );
        const t = time - turns * CYCLE;

        // The wave climbs, then the capstone answers.
        const climb = t / 3.4;
        uniforms.sweep.value = - 1.3 + climb * 2.6;
        uniforms.sweepStrength.value = climb < 1.2 ? 1 : 0;

        // The tether swells before the wave leaves, then falls back.
        uniforms.beam.value = 0.3 + 0.7 * ( ramp( t, CYCLE - 3, CYCLE - 0.5 ) + 1 - ramp( t, 0.2, 2.6 ) );

        const lift = ramp( t, 2.8, 5.4 ) - ramp( t, 10.2, 13 );
        const turn = ramp( t, 4.8, 10.6 );
        const hover = 0.3 + Math.sin( time * 0.9 ) * 0.05;

        capstone.position.copy( DIAGONAL ).multiplyScalar( hover + lift * 2.2 );
        capstone.quaternion.setFromAxisAngle( DIAGONAL, ( turns + turn ) * Math.PI * 2 / 3 );
        uniforms.gap.value = lift;

        floater.position.y = settings.altitude + Math.sin( time * 0.55 ) * 0.5;
        floater.rotation.y = time * settings.spin;

    }

    update( 0 );

    // `bake` renders the weathering of the stone, once the renderer is ready.
    return { root, uniforms, settings, update, bake: weathering.bake };

}
