
import * as THREE from 'three/webgpu';
import { pass, mrt, output, emissive } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';

import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { WaterMesh } from 'three/addons/objects/WaterMesh.js';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';

import { createPatternTextures } from './pattern.js';
import { createArtifact } from './artifact.js';

let camera, scene, renderer, renderPipeline;
let controls, water, sun, sunLight, sky, artifact, bloomPass;

const query = new URLSearchParams( window.location.search );

// ?debug adds the inspector (frame rate, settings panel) and exposes the scene.
const debug = query.has( 'debug' );
const { Inspector } = debug ? await import( 'three/addons/inspector/Inspector.js' ) : {};

// ?tiles shows the layers of the engraved designs instead of the scene.
if ( query.has( 'tiles' ) ) {

    showTiles();

} else {

    init();

}

function init() {

    //

    renderer = new THREE.WebGPURenderer();
    renderer.setPixelRatio( window.devicePixelRatio );
    renderer.setSize( window.innerWidth, window.innerHeight );
    renderer.setAnimationLoop( render );
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    if ( debug ) renderer.inspector = new Inspector();
    document.body.appendChild( renderer.domElement );

    //

    scene = new THREE.Scene();

    camera = new THREE.PerspectiveCamera( 50, window.innerWidth / window.innerHeight, 1, 20000 );
    camera.position.set( 25, 6, 25 );

    // Post-processing

    renderPipeline = new THREE.RenderPipeline( renderer );

    const scenePass = pass( scene, camera );
    // Only what emits light blooms: the channels of the artifact.
    scenePass.setMRT( mrt( {
        output,
        emissive
    } ) );

    const scenePassColor = scenePass.getTextureNode( 'output' );
    const emissivePass = scenePass.getTextureNode( 'emissive' );

    bloomPass = bloom( emissivePass );
    bloomPass.threshold.value = 0.3;
    bloomPass.strength.value = 0.4;
    bloomPass.radius.value = 0.3;

    renderPipeline.outputNode = scenePassColor.add( bloomPass ).renderOutput();

    //

    sun = new THREE.Vector3();

    sunLight = new THREE.DirectionalLight( 0xffa970, 9 );
    scene.add( sunLight );

    // What is left of the daylight, so that the stone in the shade of the sun still reads.
    scene.add( new THREE.HemisphereLight( 0x5b86ad, 0x1d3340, 5.5 ) );
    scene.environmentIntensity = 1.5;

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
            sunColor: 0xffc79a,
            waterColor: 0x001e1a,
            distortionScale: 3.7
        }
    );

    water.rotation.x = - Math.PI / 2;

    scene.add( water );

    // Skybox

    sky = new SkyMesh();
    sky.scale.setScalar( 10000 );
    scene.add( sky );

    sky.turbidity.value = 8;
    sky.rayleigh.value = 3;
    sky.mieCoefficient.value = 0.005;
    sky.mieDirectionalG.value = 0.8;
    sky.cloudCoverage.value = 0.45;
    sky.cloudDensity.value = 0.55;
    sky.cloudElevation.value = 0.5;

    const parameters = {
        elevation: 1,
        azimuth: - 178,
        exposure: 0.24
    };

    renderer.toneMappingExposure = parameters.exposure;

    const pmremGenerator = new THREE.PMREMGenerator( renderer );
    const sceneEnv = new THREE.Scene();

    let renderTarget;

    function updateSun() {

        const phi = THREE.MathUtils.degToRad( 90 - parameters.elevation );
        const theta = THREE.MathUtils.degToRad( parameters.azimuth );

        sun.setFromSphericalCoords( 1, phi, theta );

        sky.sunPosition.value.copy( sun );
        water.sunDirection.value.copy( sun ).normalize();
        sunLight.position.copy( sun ).multiplyScalar( 100 );

        if ( renderTarget !== undefined ) renderTarget.dispose();

        sceneEnv.add( sky );
        renderTarget = pmremGenerator.fromScene( sceneEnv );
        scene.add( sky );

        scene.environment = renderTarget.texture;

    }

    renderer.init().then( () => {

        artifact.bake( renderer );
        updateSun();

    } );

    // Artifact

    const crackTexture = loader.load( './textures/noise/Cracks-6.png' );
    crackTexture.wrapS = crackTexture.wrapT = THREE.RepeatWrapping;
    crackTexture.colorSpace = THREE.NoColorSpace;

    const technoTexture = loader.load( './textures/noise/Techno-8.png' );
    technoTexture.wrapS = technoTexture.wrapT = THREE.RepeatWrapping;
    technoTexture.colorSpace = THREE.NoColorSpace;

    artifact = createArtifact( {
        patterns: createPatternTextures(),
        crackTexture,
        technoTexture
    } );

    scene.add( artifact.root );

    //

    controls = new OrbitControls( camera, renderer.domElement );
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.target.set( 0, 8.5, 0 );
    controls.minDistance = 10.0;
    controls.maxDistance = 200.0;
    controls.enableDamping = true;
    controls.update();

    // Settings panel, closed until its button is pressed

    if ( debug ) {

        const gui = renderer.inspector.createParameters( 'Settings' );

        const folderSky = gui.addFolder( 'Sky' );
        folderSky.add( parameters, 'elevation', 0, 90, 0.1 ).onChange( updateSun );
        folderSky.add( parameters, 'azimuth', - 180, 180, 0.1 ).onChange( updateSun );
        folderSky.add( parameters, 'exposure', 0, 1, 0.0001 ).onChange( function ( value ) {

            renderer.toneMappingExposure = value;

        } );

        const folderArtifact = gui.addFolder( 'Artifact' );
        folderArtifact.add( artifact.uniforms.intensity, 'value', 0, 30, 0.1 ).name( 'glow' );
        folderArtifact.add( artifact.uniforms.flowSpeed, 'value', 0, 1.5, 0.01 ).name( 'flowSpeed' );
        folderArtifact.add( artifact.settings, 'spin', - 0.5, 0.5, 0.01 );
        folderArtifact.add( artifact.settings, 'altitude', 9, 30, 0.1 );

        const folderWater = gui.addFolder( 'Water' );
        folderWater.add( water.distortionScale, 'value', 0, 8, 0.1 ).name( 'distortionScale' );
        folderWater.add( water.size, 'value', 0.1, 10, 0.1 ).name( 'size' );

        const folderBloom = gui.addFolder( 'Bloom' );
        folderBloom.add( bloomPass.threshold, 'value', 0, 2, 0.01 ).name( 'threshold' );
        folderBloom.add( bloomPass.strength, 'value', 0, 3, 0.01 ).name( 'strength' );
        folderBloom.add( bloomPass.radius, 'value', 0, 1, 0.01 ).name( 'radius' );

        const folderClouds = gui.addFolder( 'Clouds' );
        folderClouds.add( sky.cloudCoverage, 'value', 0, 1, 0.01 ).name( 'coverage' );
        folderClouds.add( sky.cloudDensity, 'value', 0, 1, 0.01 ).name( 'density' );
        folderClouds.add( sky.cloudElevation, 'value', 0, 1, 0.01 ).name( 'elevation' );

        renderer.inspector.parameters.builtinButton.click();

    }

    //

    window.addEventListener( 'resize', onWindowResize );

    // `atlantis.time` freezes the animation at a given second.
    if ( debug ) window.atlantis = { renderer, scene, camera, controls, artifact, sky, bloomPass, parameters, updateSun, time: null };

}

function onWindowResize() {

    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();

    renderer.setSize( window.innerWidth, window.innerHeight );

}

function render() {

    const time = window.atlantis?.time ?? performance.now() * 0.001;

    artifact.update( time );
    controls.update();

    renderPipeline.render();

}

function showTiles() {

    const { tiles } = createPatternTextures();

    document.body.style.overflow = 'auto';
    document.body.style.background = '#333';

    for ( const layers of tiles ) {

        for ( const name of [ 'mask', 'inlay', 'height', 'progress', 'halo' ] ) {

            const canvas = layers[ name ];
            canvas.title = name;
            canvas.style.width = '48%';
            canvas.style.margin = '1%';
            canvas.style.background = '#fff';
            document.body.appendChild( canvas );

        }

    }

}
