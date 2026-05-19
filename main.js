
import * as THREE from 'three/webgpu';
import { pass, texture, uv, float, vec3, mix, uniform, positionLocal, positionWorld , fract, smoothstep, sin } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

import { Inspector } from 'three/addons/inspector/Inspector.js';

import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WaterMesh } from 'three/addons/objects/WaterMesh.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';

let container;
let camera, scene, renderer, renderPipeline;
let controls, water, sun, sky, mesh, bloomPass;
let crackEnergyTime;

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
    const scenePassColor = scenePass.getTextureNode( 'output' );

    bloomPass = bloom( scenePassColor );
    bloomPass.threshold.value = 0.9;
    bloomPass.strength.value = 0.1;
    bloomPass.radius.value = 0;

    renderPipeline.outputNode = scenePassColor.add( bloomPass );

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

    const crackTexture = loader.load( './textures/noise/Cracks-6.png' );
    crackTexture.wrapS = crackTexture.wrapT = THREE.RepeatWrapping;
    crackTexture.colorSpace = THREE.NoColorSpace;

    const crackUvScale = float( 3 );
    const crackSample = texture( crackTexture, uv().mul( crackUvScale ) );

    const baseColor = vec3( 0.72, 0.74, 0.78 );
    const crackTint = vec3( 0.80, 0.80, 0.95 );
    material.colorNode = mix( crackTint, baseColor, crackSample.r );

    material.roughnessNode = float( 0.02 ).add( crackSample.r.oneMinus().mul( 0.7 ) );
    material.metalnessNode = float( 1 ).sub( crackSample.r.oneMinus().mul( 0.25 ) );

    // Vague énergétique : remonte le long de Y local, visible surtout dans les veines (zones sombres)
    crackEnergyTime = uniform( 0 );
    const height01 = positionWorld .y.mul( 0.1 ).add( 0.7 );
    const scrollSpeed = float( 0.28 );
    const phase = fract( height01.sub( crackEnergyTime.mul( scrollSpeed ) ) );
    const distCenter = phase.sub( float( 0.5 ) ).abs();
    const pulseWide = smoothstep( float( 0 ), float( 0.22 ), distCenter ).oneMinus();
    const pulseCore = smoothstep( float( 0 ), float( 0.06 ), distCenter ).oneMinus();
    const veinMask = crackSample.r.oneMinus().pow( float( 3. ) );
    const flicker = float( 1 ).add(
        sin( crackEnergyTime.mul( 14 ).add( crackSample.r.mul( 31 ) ) ).mul( 0.12 )
    );
    const energy = veinMask.mul( pulseWide.mul( 0.55 ).add( pulseCore.mul( 0.95 ) ) ).mul( flicker );
    const energyColor = vec3( 0.2, 0.75, 1.15 );
    material.emissiveNode = energyColor.mul( energy.mul( 80.5 ) );
    material.emissiveIntensity = 20;

    mesh = new THREE.Mesh( geometry, material );
    mesh.position.y = 10;
    // mesh.scale.set(0.75, 1.0, 0.75);
    mesh.rotation.x = Math.PI / 4;
    mesh.rotation.y = Math.PI / 4;
    scene.add( mesh );

    //

    controls = new OrbitControls( camera, renderer.domElement );
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set( 0, 10, 0 );
    controls.minDistance = 40.0;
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

    if ( crackEnergyTime !== undefined ) crackEnergyTime.value = time;

    mesh.position.y = Math.sin( time ) * 1 + 10;
    // mesh.rotation.x = time * 0.5;
    // mesh.rotation.y = time * 0.5;
    // mesh.rotation.z = time * 0.51;

    renderer.render(scene, camera);
    // renderPipeline.render();

}
