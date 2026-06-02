
import * as THREE from 'three/webgpu';
import { pass, mrt, output, texture, uv, float, vec3, mix, uniform, fract, smoothstep, attribute } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

import { Inspector } from 'three/addons/inspector/Inspector.js';

import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WaterMesh } from 'three/addons/objects/WaterMesh.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';

let container;
let camera, scene, renderer, renderPipeline;
let controls, water, sun, sky, mesh, bloomPass;
let crackLineTime;
let crackLinesGroup;

init();

function init() {

    //

    renderer = new THREE.WebGPURenderer();
    renderer.setPixelRatio( window.devicePixelRatio );
    renderer.setSize( window.innerWidth, window.innerHeight );
    renderer.setAnimationLoop( render );
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.1;
    renderer.inspector = new Inspector();
    document.body.appendChild( renderer.domElement );

    //

    scene = new THREE.Scene();

    camera = new THREE.PerspectiveCamera( 55, window.innerWidth / window.innerHeight, 1, 20000 );
    camera.position.set( 30, 15, 30 );
    camera.lookAt(0, 0, 0);

    // Post-processing

    renderPipeline = new THREE.RenderPipeline( renderer );

    const scenePass = pass( scene, camera );
    scenePass.setMRT( mrt( {
        output,
        bloomIntensity: float( 0 )
    } ) );

    const scenePassColor = scenePass.getTextureNode( 'output' );
    const bloomIntensityPass = scenePass.getTextureNode( 'bloomIntensity' );

    bloomPass = bloom( scenePassColor.mul( bloomIntensityPass ) );
    bloomPass.threshold.value = 0.72;
    bloomPass.strength.value = 0.55;
    bloomPass.radius.value = 0.22;

    renderPipeline.outputNode = scenePassColor.add( bloomPass ).renderOutput();

    //

    sun = new THREE.Vector3();

    // Water

    const waterGeometry = new THREE.PlaneGeometry( 10000, 10000 );
    const loader = new THREE.TextureLoader();
    const waterNormals = loader.load( './textures/waternormals.jpg' );
    waterNormals.wrapS = waterNormals.wrapT = THREE.RepeatWrapping;

    water = new WaterMesh(
        waterGeometry,
        {
            waterNormals: waterNormals,
            sunDirection: new THREE.Vector3(),
            sunColor: 0xffffff,
            waterColor: 0x001e0f,
            distortionScale: 3.7
        }
    );

    water.rotation.x = - Math.PI / 2;

    scene.add( water );

    // Skybox

    sky = new SkyMesh();
    sky.scale.setScalar( 10000 );
    scene.add( sky );

    sky.turbidity.value = 10;
    sky.rayleigh.value = 2;
    sky.mieCoefficient.value = 0.005;
    sky.mieDirectionalG.value = 0.8;
    sky.cloudCoverage.value = 0.4;
    sky.cloudDensity.value = 0.5;
    sky.cloudElevation.value = 0.5;

    const parameters = {
        elevation: 80,
        azimuth: 180,
        exposure: 0.1
    };

    const pmremGenerator = new THREE.PMREMGenerator( renderer );
    const sceneEnv = new THREE.Scene();

    let renderTarget;

    function updateSun() {

        const phi = THREE.MathUtils.degToRad( 90 - parameters.elevation );
        const theta = THREE.MathUtils.degToRad( parameters.azimuth );

        sun.setFromSphericalCoords( 1, phi, theta );

        sky.sunPosition.value.copy( sun );
        water.sunDirection.value.copy( sun ).normalize();

        if ( renderTarget !== undefined ) renderTarget.dispose();

        sceneEnv.add( sky );
        renderTarget = pmremGenerator.fromScene( sceneEnv );
        scene.add( sky );

        scene.environment = renderTarget.texture;

    }

    renderer.init().then( updateSun );

    // Main mesh

    const geometry = new THREE.BoxGeometry( 10, 10, 10 );
    // const geometry = new THREE.OctahedronGeometry( 10, 0 );
    const material = new THREE.MeshStandardNodeMaterial( { roughness: 0, metalness: 1 } );

    const crackTexture = loader.load( './textures/noise/Cracks-6.png', () => {

        crackLinesGroup = createCrackLinesGroup( crackTexture.image, crackLineTime );
        crackLinesGroup.position.copy( mesh.position );
        crackLinesGroup.rotation.copy( mesh.rotation );
        crackLinesGroup.scale.copy( mesh.scale );
        scene.add( crackLinesGroup );

    } );
    crackTexture.wrapS = crackTexture.wrapT = THREE.RepeatWrapping;
    crackTexture.colorSpace = THREE.NoColorSpace;

    const crackUvScale = float( 3 );
    const crackSample = texture( crackTexture, uv().mul( crackUvScale ) );

    const baseColor = vec3( 0.72, 0.74, 0.78 );
    const crackTint = vec3( 0.80, 0.80, 0.95 );
    material.colorNode = mix( crackTint, baseColor, crackSample.r );

    material.roughnessNode = float( 0.02 ).add( crackSample.r.oneMinus().mul( 0.7 ) );
    material.metalnessNode = float( 1 ).sub( crackSample.r.oneMinus().mul( 0.25 ) );

    mesh = new THREE.Mesh( geometry, material );
    mesh.position.y = 10;
    // mesh.scale.set(0.75, 1.0, 0.75);
    mesh.rotation.x = Math.PI / 4;
    mesh.rotation.y = Math.PI / 4;
    scene.add( mesh );
    // mesh.visible = false;

    crackLineTime = uniform( 0 );

    //

    controls = new OrbitControls( camera, renderer.domElement );
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set( 0, 10, 0 );
    controls.minDistance = 10.0;
    controls.maxDistance = 200.0;
    controls.update();

    // GUI

    const gui = renderer.inspector.createParameters( 'Settings' );

    const folderSky = gui.addFolder( 'Sky' );
    folderSky.add( parameters, 'elevation', 0, 90, 0.1 ).onChange( updateSun );
    folderSky.add( parameters, 'azimuth', - 180, 180, 0.1 ).onChange( updateSun );
    folderSky.add( parameters, 'exposure', 0, 1, 0.0001 ).onChange( function ( value ) {

        renderer.toneMappingExposure = value;

    } );

    const folderWater = gui.addFolder( 'Water' );
    folderWater.add( water.distortionScale, 'value', 0, 8, 0.1 ).name( 'distortionScale' );
    folderWater.add( water.size, 'value', 0.1, 10, 0.1 ).name( 'size' );

    const folderBloom = gui.addFolder( 'Bloom' );
    folderBloom.add( bloomPass.threshold, 'value', 0, 1, 0.01 ).name( 'threshold' );
    folderBloom.add( bloomPass.strength, 'value', 0, 3, 0.01 ).name( 'strength' );
    folderBloom.add( bloomPass.radius, 'value', 0, 1, 0.01 ).name( 'radius' );

    const folderClouds = gui.addFolder( 'Clouds' );
    folderClouds.add( sky.cloudCoverage, 'value', 0, 1, 0.01 ).name( 'coverage' );
    folderClouds.add( sky.cloudDensity, 'value', 0, 1, 0.01 ).name( 'density' );
    folderClouds.add( sky.cloudElevation, 'value', 0, 1, 0.01 ).name( 'elevation' );

    //

    window.addEventListener( 'resize', onWindowResize );

}

function onWindowResize() {

    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();

    renderer.setSize( window.innerWidth, window.innerHeight );

}

function render() {

    const time = performance.now() * 0.001;

    if ( crackLineTime !== undefined ) crackLineTime.value = time;

    mesh.position.y = Math.sin( time ) * 1 + 10;
    // mesh.rotation.x = time * 0.5;
    // mesh.rotation.y = time * 0.5;
    // mesh.rotation.z = time * 0.51;

    if ( crackLinesGroup ) {

        crackLinesGroup.position.copy( mesh.position );
        crackLinesGroup.rotation.copy( mesh.rotation );
        crackLinesGroup.scale.copy( mesh.scale );

    }

    renderPipeline.render();

}

function createCrackLinesGroup( image, timeUniform ) {

    const cracks = extractCrackPolylines( image, {
        threshold: 58,
        minComponentPixels: 10,
        maxLines: 220,
        simplifyStep: 1
    } );

    console.log(cracks);

    const group = new THREE.Group();
    const cubeHalfSize = 5;
    const speed = float( 0.17 );
    const headWidth = float( 0.12 );
    const bodyFeather = float( 0.12 );

    for ( let faceIndex = 0; faceIndex < 6; faceIndex ++ ) {

        for ( let lineIndex = 0; lineIndex < cracks.length; lineIndex ++ ) {

            const polyline = cracks[ lineIndex ];
            if ( polyline.length < 2 ) continue;

            const geometry = new THREE.BufferGeometry();
            const positions = new Float32Array( polyline.length * 3 );
            const lineProgress = new Float32Array( polyline.length );

            for ( let i = 0; i < polyline.length; i ++ ) {

                const p = polyline[ i ];
                const u = p.x;
                const v = p.y;
                const localX = ( u - 0.5 ) * 10;
                const localY = ( v - 0.5 ) * 10;
                const pos = mapFacePosition( localX, localY, cubeHalfSize, faceIndex );

                positions[ i * 3 + 0 ] = pos.x;
                positions[ i * 3 + 1 ] = pos.y;
                positions[ i * 3 + 2 ] = pos.z;
                lineProgress[ i ] = i / Math.max( 1, polyline.length - 1 );

            }

            geometry.setAttribute( 'position', new THREE.BufferAttribute( positions, 3 ) );
            geometry.setAttribute( 'lineProgress', new THREE.BufferAttribute( lineProgress, 1 ) );

            const material = new THREE.LineBasicNodeMaterial( {
                transparent: true,
                depthWrite: false,
                depthTest: false,
                blending: THREE.AdditiveBlending
            } );
            material.mrtNode = mrt( {
                bloomIntensity: uniform( 1 )
            } );

            const progress = attribute( 'lineProgress', 'float' );
            const delayUniform = uniform( lineIndex * 0.022 + faceIndex * 0.03 );
            const cycle = fract( timeUniform.mul( speed ).sub( delayUniform ) );
            const onPhase = float( 0.64 );
            const headProgress = cycle.div( onPhase ).clamp( 0, 1 );
            const globalFade = smoothstep( onPhase, float( 1.0 ), cycle ).oneMinus();

            const tailStart = headProgress.sub( float( 0.60 ) );
            const afterTail = smoothstep( tailStart.sub( bodyFeather ), tailStart, progress );
            const beforeHead = smoothstep( headProgress, headProgress.add( bodyFeather ), progress ).oneMinus();
            const body = afterTail.mul( beforeHead );
            const head = smoothstep( headWidth, float( 0 ), progress.sub( headProgress ).abs() );

            material.colorNode = vec3( 3.6, 3.6, 4.0 );
            material.opacityNode = body.mul( 0.55 ).add( head.mul( 0.95 ) ).mul( globalFade );

            const line = new THREE.Line( geometry, material );
            group.add( line );

        }

    }

    return group;

}

function mapFacePosition( x, y, halfSize, faceIndex ) {

    const surfaceOffset = 0.05;

    switch ( faceIndex ) {

        case 0: return new THREE.Vector3( x, y, halfSize + surfaceOffset ); // front +Z
        case 1: return new THREE.Vector3( - x, y, - halfSize - surfaceOffset ); // back -Z
        case 2: return new THREE.Vector3( halfSize + surfaceOffset, y, x ); // right +X
        case 3: return new THREE.Vector3( - halfSize - surfaceOffset, y, - x ); // left -X
        case 4: return new THREE.Vector3( x, halfSize + surfaceOffset, - y ); // top +Y
        default: return new THREE.Vector3( x, - halfSize - surfaceOffset, y ); // bottom -Y

    }

}

function extractCrackPolylines( image, options ) {

    const threshold = options.threshold ?? 40;
    const minComponentPixels = options.minComponentPixels ?? 20;
    const maxLines = options.maxLines ?? 50;
    const simplifyStep = options.simplifyStep ?? 2;

    const canvas = document.createElement( 'canvas' );
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext( '2d', { willReadFrequently: true } );
    context.drawImage( image, 0, 0 );

    const { data, width, height } = context.getImageData( 0, 0, canvas.width, canvas.height );
    const buildMask = ( limit, invert ) => {

        const nextMask = new Uint8Array( width * height );
        for ( let i = 0; i < width * height; i ++ ) {

            const idx = i * 4;
            const luminance = data[ idx ] * 0.2126 + data[ idx + 1 ] * 0.7152 + data[ idx + 2 ] * 0.0722;
            if ( invert ? luminance >= limit : luminance <= limit ) nextMask[ i ] = 1;

        }

        return nextMask;

    };

    const luminances = new Float32Array( width * height );
    for ( let i = 0; i < width * height; i ++ ) {

        const idx = i * 4;
        luminances[ i ] = data[ idx ] * 0.2126 + data[ idx + 1 ] * 0.7152 + data[ idx + 2 ] * 0.0722;

    }

    const sorted = Array.from( luminances );
    sorted.sort( ( a, b ) => a - b );
    const p20 = sorted[ Math.floor( sorted.length * 0.20 ) ] ?? threshold;
    const adaptiveDarkThreshold = Math.min( 180, Math.max( threshold, p20 + 12 ) );

    let lines = extractLinesFromMask( closeMask( buildMask( adaptiveDarkThreshold, false ), width, height, 1 ), {
        width,
        height,
        minComponentPixels,
        maxLines,
        simplifyStep
    } );

    if ( lines.length === 0 ) {

        const thresholdSweep = [ adaptiveDarkThreshold + 12, adaptiveDarkThreshold + 24, 128, 160, 192, 216 ];
        for ( const sweepThreshold of thresholdSweep ) {

            lines = extractLinesFromMask( closeMask( buildMask( sweepThreshold, false ), width, height, 1 ), {
                width,
                height,
                minComponentPixels: Math.max( 4, Math.floor( minComponentPixels / 3 ) ),
                maxLines,
                simplifyStep
            } );
            if ( lines.length > 0 ) break;

        }

    }

    if ( lines.length === 0 ) {

        lines = extractLinesFromMask( closeMask( buildMask( 200, true ), width, height, 1 ), {
            width,
            height,
            minComponentPixels: Math.max( 4, Math.floor( minComponentPixels / 3 ) ),
            maxLines,
            simplifyStep
        } );

    }

    console.log( 'extractCrackPolylines', {
        width,
        height,
        lines: lines.length
    } );

    return lines;

}

function closeMask( inputMask, width, height, iterations = 1 ) {

    let mask = inputMask;
    for ( let i = 0; i < iterations; i ++ ) {
        mask = dilateMask( mask, width, height );
        mask = erodeMask( mask, width, height );
    }

    return mask;

}

function dilateMask( inputMask, width, height ) {

    const output = new Uint8Array( width * height );

    for ( let y = 0; y < height; y ++ ) {
        for ( let x = 0; x < width; x ++ ) {

            let value = 0;
            for ( let oy = - 1; oy <= 1 && value === 0; oy ++ ) {
                for ( let ox = - 1; ox <= 1; ox ++ ) {

                    const nx = x + ox;
                    const ny = y + oy;
                    if ( nx < 0 || ny < 0 || nx >= width || ny >= height ) continue;
                    if ( inputMask[ ny * width + nx ] ) {
                        value = 1;
                        break;
                    }

                }
            }

            output[ y * width + x ] = value;

        }
    }

    return output;

}

function erodeMask( inputMask, width, height ) {

    const output = new Uint8Array( width * height );

    for ( let y = 0; y < height; y ++ ) {
        for ( let x = 0; x < width; x ++ ) {

            let value = 1;
            for ( let oy = - 1; oy <= 1 && value === 1; oy ++ ) {
                for ( let ox = - 1; ox <= 1; ox ++ ) {

                    const nx = x + ox;
                    const ny = y + oy;
                    if ( nx < 0 || ny < 0 || nx >= width || ny >= height ) {
                        value = 0;
                        break;
                    }
                    if ( ! inputMask[ ny * width + nx ] ) {
                        value = 0;
                        break;
                    }

                }
            }

            output[ y * width + x ] = value;

        }
    }

    return output;

}

function extractLinesFromMask( mask, options ) {

    const width = options.width;
    const height = options.height;
    const minComponentPixels = options.minComponentPixels;
    const maxLines = options.maxLines;
    const simplifyStep = options.simplifyStep;
    const visited = new Uint8Array( width * height );
    const lines = [];

    for ( let i = 0; i < width * height; i ++ ) {

        if ( ! mask[ i ] || visited[ i ] ) continue;

        const component = collectComponent( i, mask, visited, width, height );
        if ( component.length < minComponentPixels ) continue;

        const polyline = traceComponentPath( component, mask, width, height );
        if ( polyline.length < 2 ) continue;

        const simplified = [];
        for ( let p = 0; p < polyline.length; p += simplifyStep ) simplified.push( polyline[ p ] );
        if ( polyline.length % simplifyStep !== 0 ) simplified.push( polyline[ polyline.length - 1 ] );

        lines.push( simplified.map( ( point ) => ( {
            x: point.x / Math.max( 1, width - 1 ),
            y: 1 - point.y / Math.max( 1, height - 1 )
        } ) ) );

        if ( lines.length >= maxLines ) break;

    }

    return lines;

}

function collectComponent( startIndex, mask, visited, width, height ) {

    const queue = [ startIndex ];
    const component = [];
    visited[ startIndex ] = 1;

    while ( queue.length > 0 ) {

        const current = queue.pop();
        component.push( current );
        const cx = current % width;
        const cy = Math.floor( current / width );

        for ( let oy = - 1; oy <= 1; oy ++ ) {
            for ( let ox = - 1; ox <= 1; ox ++ ) {

                if ( ox === 0 && oy === 0 ) continue;

                const nx = cx + ox;
                const ny = cy + oy;
                if ( nx < 0 || ny < 0 || nx >= width || ny >= height ) continue;
                const ni = ny * width + nx;

                if ( mask[ ni ] && ! visited[ ni ] ) {

                    visited[ ni ] = 1;
                    queue.push( ni );

                }

            }
        }

    }

    return component;

}

function traceComponentPath( component, mask, width, height ) {

    const componentSet = new Set( component );
    const neighborsMap = new Map();

    for ( const index of component ) {

        const x = index % width;
        const y = Math.floor( index / width );
        const neighbors = [];

        for ( let oy = - 1; oy <= 1; oy ++ ) {
            for ( let ox = - 1; ox <= 1; ox ++ ) {

                if ( ox === 0 && oy === 0 ) continue;

                const nx = x + ox;
                const ny = y + oy;
                if ( nx < 0 || ny < 0 || nx >= width || ny >= height ) continue;

                const ni = ny * width + nx;
                if ( componentSet.has( ni ) && mask[ ni ] ) neighbors.push( ni );

            }
        }

        neighborsMap.set( index, neighbors );

    }

    // Approximation du "tronc" principal de la fissure:
    // on prend le plus long chemin du graphe (double BFS).
    const seed = component[ 0 ];
    const first = getFarthestNode( seed, neighborsMap );
    const second = getFarthestNode( first.node, neighborsMap );

    const path = [];
    let cursor = second.node;
    while ( cursor !== - 1 ) {

        const x = cursor % width;
        const y = Math.floor( cursor / width );
        path.push( { x, y } );
        cursor = second.parent.get( cursor ) ?? - 1;

    }

    path.reverse();

    return path;

}

function getFarthestNode( start, neighborsMap ) {

    const queue = [ start ];
    const visited = new Set( [ start ] );
    const parent = new Map( [ [ start, - 1 ] ] );
    const distance = new Map( [ [ start, 0 ] ] );
    let farthestNode = start;
    let maxDistance = 0;

    while ( queue.length > 0 ) {

        const current = queue.shift();
        const currentDistance = distance.get( current ) ?? 0;
        if ( currentDistance > maxDistance ) {
            maxDistance = currentDistance;
            farthestNode = current;
        }

        const neighbors = neighborsMap.get( current ) || [];
        for ( const next of neighbors ) {

            if ( visited.has( next ) ) continue;
            visited.add( next );
            parent.set( next, current );
            distance.set( next, currentDistance + 1 );
            queue.push( next );

        }

    }

    return { node: farthestNode, parent, distance: maxDistance };

}
